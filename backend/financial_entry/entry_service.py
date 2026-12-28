"""Data Entry: load a month's rows and save the admin's choices.

Saving a row creates (or links) records in the *existing* tables only:
- deposit + donor          → PaymentRecord on that donor (or the donor's own matching entry is linked)
- deposit + other income   → AdditionIncomeRecord
- withdrawal + expense     → ExpenseRecord

Combined donors follow the Combine Payment page rule: the payment is stored on the
main donor; an active parent donor can't be picked.
"""
from __future__ import annotations

import re
from dataclasses import dataclass, field
from datetime import date

from django.db import IntegrityError, transaction
from django.db.models import Exists, OuterRef

from accounts.models import User, UserRole
from payments.models import (
    AdditionIncomeRecord,
    CombinePaymentMapping,
    ExpenseCategory,
    ExpenseRecord,
    IncomeCategory,
    PaymentMode,
    PaymentRecord,
    PaymentStatus,
)
from payments.services import passbook_regeneration_guard, regenerate_donor_passbook

from .models import DonorFinancialDataEntry, PaymentLinkType
from .services import UploadRejected, format_month, parse_month

DUPLICATE_WINDOW_DAYS = 3
PAYMENT_NOTE_PREFIX = "Bank statement"
TRACKER_NOTE_PREFIX = "From Financial Data Entry"


class SaveRejected(Exception):
    def __init__(self, message: str, errors: dict[int, str] | None = None):
        super().__init__(message)
        self.message = message
        self.errors = errors or {}


# --------------------------------------------------------------------------- remarks

def payment_mode_from_remarks(remarks: str) -> str:
    text = (remarks or "").strip().upper()
    if text.startswith("UPI/"):
        return PaymentMode.UPI
    if text.startswith(("NEFT", "RTGS", "MMT/IMPS", "BIL/INFT", "BIL/NEFT", "BIL/RTGS")):
        return PaymentMode.NEFT
    if text.startswith(("BY CASH", "CAM/")):
        return PaymentMode.CASH
    return PaymentMode.OTHER


def reference_from_remarks(remarks: str) -> str:
    """UTR / IMPS / UPI reference number from the bank remarks, else the remarks themselves."""
    text = (remarks or "").strip()
    upper = text.upper()
    parts = [p.strip() for p in text.split("/")]
    if upper.startswith(("UPI/", "MMT/")):
        for part in parts[1:]:
            if part.isdigit() and len(part) >= 10:
                return part
    elif upper.startswith("BIL/") and len(parts) >= 3 and parts[2]:
        return parts[2]
    elif upper.startswith(("NEFT-", "RTGS-")):
        pieces = text.split("-")
        if len(pieces) >= 2 and pieces[1].strip():
            return pieces[1].strip()
    return text[:255]


def _donor_label(donor) -> str:
    """Donors are identified by phone number on the Data Entry page."""
    return getattr(donor, "phone_number", "") or "?"


# --------------------------------------------------------------------------- combined donors

@dataclass
class CombinedInfo:
    # main donor id → ["D45", "D46"]
    parents_of_main: dict[int, list[str]] = field(default_factory=dict)
    # parent donor id → (main donor id, "D12")
    main_of_parent: dict[int, tuple[int, str]] = field(default_factory=dict)


def combined_info_for(month: date) -> CombinedInfo:
    info = CombinedInfo()
    mappings = CombinePaymentMapping.objects.select_related("main_donor__profile", "parent_donor__profile")
    for mapping in mappings:
        if not mapping.is_active_on(month):
            continue
        info.parents_of_main.setdefault(mapping.main_donor_id, []).append(_donor_label(mapping.parent_donor))
        info.main_of_parent[mapping.parent_donor_id] = (mapping.main_donor_id, _donor_label(mapping.main_donor))
    for labels in info.parents_of_main.values():
        labels.sort()
    return info


# --------------------------------------------------------------------------- duplicate check

def find_donor_own_payment(
    entry: DonorFinancialDataEntry,
    donor_id: int,
    exclude_payment_ids: set[int] | None = None,
) -> PaymentRecord | None:
    """The donor's own success payment that matches this bank line (same amount, ±3 days or same reference)."""
    linked_elsewhere = DonorFinancialDataEntry.objects.filter(payment_record=OuterRef("pk")).exclude(pk=entry.pk)
    candidates = (
        PaymentRecord.objects.filter(
            donor_id=donor_id,
            status=PaymentStatus.SUCCESS,
            registration__isnull=True,
            amount=entry.deposit_amount,
        )
        .exclude(Exists(linked_elsewhere))
        .exclude(notes__startswith=PAYMENT_NOTE_PREFIX)
    )
    if exclude_payment_ids:
        candidates = candidates.exclude(pk__in=exclude_payment_ids)

    reference = reference_from_remarks(entry.transaction_remarks)
    best: PaymentRecord | None = None
    best_score: tuple[int, int] | None = None
    for payment in candidates:
        ref = (payment.transaction_reference or "").strip()
        ref_match = bool(ref) and len(ref) >= 6 and (
            ref.lower() == reference.lower() or ref.lower() in entry.transaction_remarks.lower()
        )
        day_gap = None
        if payment.payment_month:
            day_gap = abs((payment.payment_month - entry.transaction_date).days)
        in_window = day_gap is not None and day_gap <= DUPLICATE_WINDOW_DAYS
        if not (ref_match or in_window):
            continue
        score = (0 if ref_match else 1, day_gap if day_gap is not None else 999)
        if best_score is None or score < best_score:
            best, best_score = payment, score
    return best


# --------------------------------------------------------------------------- save

@dataclass
class RowInput:
    id: int
    expense_category: str
    donor_id: int | None
    other_income_details: str
    other_income_note: str


def _text(value, limit: int) -> str:
    return ("" if value is None else str(value)).strip()[:limit]


def _parse_rows(rows_data) -> list[RowInput]:
    if not isinstance(rows_data, list) or not rows_data:
        raise SaveRejected("Nothing to save.")
    parsed: list[RowInput] = []
    seen: set[int] = set()
    for raw in rows_data:
        if not isinstance(raw, dict):
            raise SaveRejected("Invalid data sent.")
        try:
            row_id = int(raw.get("id"))
        except (TypeError, ValueError):
            raise SaveRejected("Invalid row id sent.")
        if row_id in seen:
            raise SaveRejected("The same row was sent twice.")
        seen.add(row_id)
        donor_raw = raw.get("donor_id")
        donor_id = None
        if donor_raw not in (None, "", 0, "0"):
            try:
                donor_id = int(donor_raw)
            except (TypeError, ValueError):
                raise SaveRejected("Invalid donor sent.")
        parsed.append(
            RowInput(
                id=row_id,
                expense_category=_text(raw.get("expense_category"), 128),
                donor_id=donor_id,
                other_income_details=_text(raw.get("other_income_details"), 128),
                other_income_note=_text(raw.get("other_income_note"), 255),
            )
        )
    return parsed


def _validate(rows: list[RowInput], entries: dict[int, DonorFinancialDataEntry], month: date):
    errors: dict[int, str] = {}
    expense_names = set(ExpenseCategory.objects.values_list("name", flat=True))
    income_names = set(IncomeCategory.objects.values_list("name", flat=True))
    donor_ids = {r.donor_id for r in rows if r.donor_id}
    donors = {
        u.id: u
        for u in User.objects.filter(id__in=donor_ids, role=UserRole.DONOR).select_related("profile")
    }
    combined = combined_info_for(month)

    for row in rows:
        entry = entries.get(row.id)
        if entry is None:
            errors[row.id] = "This row is not in the selected month."
            continue
        label = f"S No {entry.s_no}"
        if entry.withdrawal_amount > 0:
            if row.donor_id or row.other_income_details:
                errors[row.id] = f"{label}: a withdrawal can only have an Expense category."
            elif row.expense_category and row.expense_category not in expense_names:
                errors[row.id] = f"{label}: “{row.expense_category}” is not an Expense category."
            continue
        if entry.deposit_amount <= 0:
            if row.donor_id or row.other_income_details or row.expense_category:
                errors[row.id] = f"{label}: this row has no amount."
            continue
        # Deposit row.
        if row.expense_category:
            errors[row.id] = f"{label}: a deposit can't have an Expense category."
        elif row.donor_id and row.other_income_details:
            errors[row.id] = f"{label}: choose either a Donor or Other Income, not both."
        elif row.other_income_details and row.other_income_details not in income_names:
            errors[row.id] = f"{label}: “{row.other_income_details}” is not an Income category."
        elif row.donor_id:
            donor = donors.get(row.donor_id)
            if donor is None:
                errors[row.id] = f"{label}: donor not found."
            elif row.donor_id in combined.main_of_parent and row.donor_id != entry.donor_id:
                _, main_label = combined.main_of_parent[row.donor_id]
                errors[row.id] = (
                    f"{label}: {_donor_label(donor)} is combined under {main_label}. "
                    f"Select {main_label}, as on the Combine Payment page."
                )
    return errors, donors, combined


@dataclass
class SaveSummary:
    rows_saved: int = 0
    donors: list[dict] = field(default_factory=list)
    expenses: int = 0
    incomes: int = 0
    removed: int = 0
    touched_donor_ids: set[int] = field(default_factory=set)

    def as_dict(self) -> dict:
        return {
            "rows_saved": self.rows_saved,
            "donors_updated": self.donors,
            "expense_records": self.expenses,
            "income_records": self.incomes,
            "records_removed": self.removed,
        }


def _undo_payment(entry: DonorFinancialDataEntry, summary: SaveSummary) -> None:
    payment = entry.payment_record
    link_type = entry.payment_link_type
    entry.payment_record = None
    entry.payment_link_type = ""
    if payment is None:
        return
    summary.touched_donor_ids.add(payment.donor_id)
    if link_type == PaymentLinkType.CREATED:
        payment.delete()
        summary.removed += 1


def _apply_donor(
    entry: DonorFinancialDataEntry,
    donor: User,
    combined: CombinedInfo,
    user,
    summary: SaveSummary,
    linked_in_batch: set[int],
) -> None:
    month_label = format_month(entry.statement_month)
    number = getattr(getattr(donor, "profile", None), "donor_number", None)
    parents = combined.parents_of_main.get(donor.id, [])
    entry.donor = donor
    entry.donor_number = number
    entry.donor_name = donor.name[:255]
    entry.combined_parent_note = f"Combined: covers {', '.join(parents)}"[:255] if parents else ""

    own = find_donor_own_payment(entry, donor.id, exclude_payment_ids=linked_in_batch)
    if own is not None:
        entry.payment_record = own
        entry.payment_link_type = PaymentLinkType.LINKED
    else:
        notes = f"{PAYMENT_NOTE_PREFIX} {month_label} · S No {entry.s_no}"
        if parents:
            notes += " · Combined payment (main donor)"
        entry.payment_record = PaymentRecord.objects.create(
            donor=donor,
            amount=entry.deposit_amount,
            currency="INR",
            mode=payment_mode_from_remarks(entry.transaction_remarks),
            status=PaymentStatus.SUCCESS,
            transaction_reference=reference_from_remarks(entry.transaction_remarks)[:255],
            payment_month=entry.transaction_date,
            notes=notes,
        )
        entry.payment_link_type = PaymentLinkType.CREATED
    linked_in_batch.add(entry.payment_record.pk)
    summary.touched_donor_ids.add(donor.id)
    summary.donors.append(
        {
            "s_no": entry.s_no,
            "donor_id": donor.id,
            "donor_number": number,
            "donor_phone": donor.phone_number,
            "donor_name": donor.name,
            "amount": str(entry.deposit_amount),
            "date": entry.transaction_date.isoformat(),
            "link_type": entry.payment_link_type,
            "combined_parent_note": entry.combined_parent_note,
        }
    )


def _tracker_note(entry: DonorFinancialDataEntry) -> str:
    return f"{TRACKER_NOTE_PREFIX} · {format_month(entry.statement_month)} · S No {entry.s_no}"


def _apply_expense(entry: DonorFinancialDataEntry, category: str, user, summary: SaveSummary) -> None:
    record = entry.expense_record
    if not category:
        if record is not None:
            entry.expense_record = None
            record.delete()
            summary.removed += 1
        entry.expense_category = ""
        return
    if record is None:
        entry.expense_record = ExpenseRecord.objects.create(
            transaction_date=entry.transaction_date,
            category=category,
            amount=entry.withdrawal_amount,
            transaction_no=reference_from_remarks(entry.transaction_remarks)[:128],
            remarks=entry.transaction_remarks,
            notes=_tracker_note(entry),
            created_by=user,
        )
    elif record.category != category:
        record.category = category
        record.save(update_fields=["category", "updated_at"])
    entry.expense_category = category
    summary.expenses += 1


def _apply_income(entry: DonorFinancialDataEntry, category: str, note: str, user, summary: SaveSummary) -> None:
    record = entry.income_record
    if not category:
        if record is not None:
            entry.income_record = None
            record.delete()
            summary.removed += 1
        entry.other_income_details = ""
        entry.other_income_note = ""
        return
    if record is None:
        entry.income_record = AdditionIncomeRecord.objects.create(
            transaction_date=entry.transaction_date,
            category=category,
            amount=entry.deposit_amount,
            transaction_no=reference_from_remarks(entry.transaction_remarks)[:128],
            comments=entry.transaction_remarks,
            remarks=note,
            notes=_tracker_note(entry),
            created_by=user,
        )
    elif record.category != category or record.remarks != note:
        record.category = category
        record.remarks = note
        record.save(update_fields=["category", "remarks", "updated_at"])
    entry.other_income_details = category
    entry.other_income_note = note
    summary.incomes += 1


def _row_changed(entry: DonorFinancialDataEntry, row: RowInput) -> bool:
    if entry.withdrawal_amount > 0:
        return (
            row.expense_category != entry.expense_category
            or (bool(row.expense_category) and entry.expense_record_id is None)
        )
    return (
        row.donor_id != entry.donor_id
        or (row.donor_id is not None and entry.payment_record_id is None)
        or row.other_income_details != entry.other_income_details
        or (bool(row.other_income_details) and entry.income_record_id is None)
        or (bool(row.other_income_details) and row.other_income_note != entry.other_income_note)
    )


def save_entries(month_value, rows_data, user) -> dict:
    """Save the changed rows of one month in a single transaction. Raises SaveRejected."""
    try:
        month = parse_month(month_value)
    except UploadRejected as exc:
        raise SaveRejected(str(exc))
    rows = _parse_rows(rows_data)
    summary = SaveSummary()

    try:
        with passbook_regeneration_guard(), transaction.atomic():
            entries = {
                e.id: e
                for e in DonorFinancialDataEntry.objects.select_for_update(of=("self",))
                .select_related("payment_record", "expense_record", "income_record")
                .filter(statement_month=month, id__in=[r.id for r in rows])
            }
            errors, donors, combined = _validate(rows, entries, month)
            if errors:
                raise SaveRejected("Some rows can't be saved. Please check the highlighted rows.", errors)

            linked_in_batch: set[int] = {
                e.payment_record_id
                for e in DonorFinancialDataEntry.objects.filter(statement_month=month)
                .exclude(id__in=[r.id for r in rows])
                .exclude(payment_record__isnull=True)
            }
            for row in rows:
                entry = entries[row.id]
                if not _row_changed(entry, row):
                    continue
                if entry.withdrawal_amount > 0:
                    _apply_expense(entry, row.expense_category, user, summary)
                else:
                    donor_changed = row.donor_id != entry.donor_id or (
                        row.donor_id is not None and entry.payment_record_id is None
                    )
                    if donor_changed:
                        _undo_payment(entry, summary)
                        if row.donor_id:
                            _apply_donor(entry, donors[row.donor_id], combined, user, summary, linked_in_batch)
                        else:
                            entry.donor = None
                            entry.donor_number = None
                            entry.donor_name = ""
                            entry.combined_parent_note = ""
                    _apply_income(entry, row.other_income_details, row.other_income_note, user, summary)
                entry.updated_by = user
                entry.save()
                summary.rows_saved += 1
    except IntegrityError:
        raise SaveRejected(
            "These rows were changed by someone else at the same time. Reload the month and try again."
        )

    # Rebuild passbooks (existing code) once per donor, after the commit.
    for donor_id in sorted(summary.touched_donor_ids):
        regenerate_donor_passbook(donor_id, ensure_dues=False)
    return summary.as_dict()


# --------------------------------------------------------------------------- read

def donor_options(month: date) -> list[dict]:
    combined = combined_info_for(month)
    donors = (
        User.objects.filter(role=UserRole.DONOR)
        .select_related("profile")
        .order_by("name", "phone_number")
    )
    options = []
    for donor in donors:
        number = getattr(getattr(donor, "profile", None), "donor_number", None)
        parents = combined.parents_of_main.get(donor.id, [])
        main = combined.main_of_parent.get(donor.id)
        options.append(
            {
                "id": donor.id,
                "donor_number": number,
                "phone_number": donor.phone_number,
                "name": donor.name,
                "is_active": donor.is_active,
                "combined_parents": ", ".join(parents),
                "paid_via": main[1] if main else "",
                "paid_via_id": main[0] if main else None,
            }
        )
    return options


def category_options() -> dict:
    return {
        "expense_categories": list(
            ExpenseCategory.objects.filter(is_active=True)
            .order_by("group_key", "display_order", "name")
            .values_list("name", flat=True)
        ),
        "income_categories": list(
            IncomeCategory.objects.order_by("display_order", "name").values_list("name", flat=True)
        ),
    }


def duplicate_hint(entry: DonorFinancialDataEntry, donor_id: int) -> dict | None:
    if entry.deposit_amount <= 0:
        return None
    payment = find_donor_own_payment(entry, donor_id)
    if payment is None:
        return None
    return {
        "id": payment.id,
        "amount": str(payment.amount),
        "payment_date": payment.payment_month.isoformat() if payment.payment_month else None,
        "transaction_reference": payment.transaction_reference,
        "mode": payment.mode,
    }


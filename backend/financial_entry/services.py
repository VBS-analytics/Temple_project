"""Business logic for Financial Data Entry.

Step 1: statement upload. (Saving donor / expense / income entries comes in step 3.)
"""
from __future__ import annotations

import hashlib
import re
from dataclasses import dataclass
from datetime import date

from django.db import IntegrityError, transaction

from .models import (
    BankStatementUpload,
    BankStatementUploadLog,
    DonorFinancialDataEntry,
    UploadStatus,
)
from .statement_parser import ParsedRow, StatementFormatError, parse_statement

MAX_UPLOAD_BYTES = 5 * 1024 * 1024
MONTH_PATTERN = re.compile(r"^(0[1-9]|1[0-2])-(\d{4})$")


class UploadRejected(Exception):
    """Upload refused; the message is shown to the admin and stored in the log."""


@dataclass
class UploadResult:
    log: BankStatementUploadLog
    ok: bool


def parse_month(value: str | None) -> date:
    """'08-2026' → date(2026, 8, 1). Raises UploadRejected for anything else."""
    match = MONTH_PATTERN.match((value or "").strip())
    if not match:
        raise UploadRejected("Select the month in mm-yyyy format (for example 08-2026).")
    return date(int(match.group(2)), int(match.group(1)), 1)


def format_month(value: date | None) -> str:
    return value.strftime("%m-%Y") if value else ""


def _fingerprint(account_number: str, row: ParsedRow) -> str:
    raw = "|".join(
        [
            account_number or "",
            row.transaction_date.isoformat(),
            row.transaction_remarks,
            f"{row.withdrawal_amount:.2f}",
            f"{row.deposit_amount:.2f}",
            f"{row.balance:.2f}" if row.balance is not None else "",
            str(row.s_no),
        ]
    )
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


def _month_has_entries(log: BankStatementUploadLog) -> bool:
    entries = DonorFinancialDataEntry.objects.filter(bank_row__upload_log=log)
    return any(entry.is_filled for entry in entries)


def _known_account_number() -> str:
    previous = (
        BankStatementUploadLog.objects.filter(status__in=[UploadStatus.SAVED, UploadStatus.REPLACED])
        .exclude(account_number="")
        .order_by("-uploaded_at", "-id")
        .first()
    )
    return previous.account_number if previous else ""


def _reject(month: date | None, file_name: str, sha: str, message: str, user, **extra) -> UploadResult:
    log = BankStatementUploadLog.objects.create(
        statement_month=month,
        file_name=file_name[:255],
        file_sha256=sha,
        status=UploadStatus.REJECTED,
        message=message,
        uploaded_by=user if getattr(user, "is_authenticated", False) else None,
        **extra,
    )
    return UploadResult(log=log, ok=False)


def process_upload(month_value: str | None, uploaded_file, user) -> UploadResult:
    """Validate and save one month of a bank statement.

    Always returns a log row: status 'saved' when ok, 'rejected' with the reason otherwise.
    """
    file_name = getattr(uploaded_file, "name", "") or ""
    month: date | None = None
    sha = ""
    try:
        month = parse_month(month_value)
        if uploaded_file is None:
            raise UploadRejected("Choose the bank statement file to upload.")
        if not file_name.lower().endswith((".xls", ".xlsx")):
            raise UploadRejected("Only .xls or .xlsx bank statement files can be uploaded.")
        if getattr(uploaded_file, "size", 0) > MAX_UPLOAD_BYTES:
            raise UploadRejected("The file is larger than 5 MB.")
        content = uploaded_file.read()
        sha = hashlib.sha256(content).hexdigest()
        statement = parse_statement(content, file_name)
    except (UploadRejected, StatementFormatError) as exc:
        return _reject(month, file_name, sha, str(exc), user)

    header = {
        "account_number": statement.account_number,
        "period_from": statement.period_from,
        "period_to": statement.period_to,
        "rows_in_file": len(statement.rows),
    }

    known_account = _known_account_number()
    if known_account and statement.account_number and statement.account_number != known_account:
        return _reject(
            month, file_name, sha,
            "This statement is for a different bank account than earlier uploads.",
            user, **header,
        )

    month_rows = [
        row for row in statement.rows
        if row.transaction_date.year == month.year and row.transaction_date.month == month.month
    ]
    skipped = len(statement.rows) - len(month_rows)
    if not month_rows:
        months_in_file = sorted(
            {(r.transaction_date.year, r.transaction_date.month) for r in statement.rows}
        )
        available = ", ".join(f"{m:02d}-{y}" for y, m in months_in_file)
        return _reject(
            month, file_name, sha,
            f"No transactions for {format_month(month)} in this file. "
            f"This file has transactions for: {available}. Select one of these months.",
            user, rows_skipped=skipped, **header,
        )

    try:
        with transaction.atomic():
            existing = (
                BankStatementUploadLog.objects.select_for_update()
                .filter(statement_month=month, status=UploadStatus.SAVED)
                .first()
            )
            replaced_note = ""
            if existing is not None:
                if _month_has_entries(existing):
                    raise UploadRejected(
                        f"{format_month(month)} is already uploaded and has entries, so it can't be uploaded again."
                    )
                existing.rows.all().delete()  # entry rows go with them (CASCADE)
                existing.status = UploadStatus.REPLACED
                existing.message = (existing.message + " " if existing.message else "") + "Replaced by a new upload."
                existing.save(update_fields=["status", "message"])
                replaced_note = " The earlier upload for this month (no entries yet) was replaced."

            log = BankStatementUploadLog.objects.create(
                statement_month=month,
                file_name=file_name[:255],
                file_sha256=sha,
                rows_saved=len(month_rows),
                rows_skipped=skipped,
                status=UploadStatus.SAVED,
                message=f"{len(month_rows)} rows saved for {format_month(month)}; "
                        f"{skipped} rows from other months skipped.{replaced_note}",
                uploaded_by=user if getattr(user, "is_authenticated", False) else None,
                **header,
            )
            bank_rows = BankStatementUpload.objects.bulk_create(
                [
                    BankStatementUpload(
                        upload_log=log,
                        statement_month=month,
                        s_no=row.s_no,
                        transaction_date=row.transaction_date,
                        cheque_number=row.cheque_number,
                        transaction_remarks=row.transaction_remarks,
                        withdrawal_amount=row.withdrawal_amount,
                        deposit_amount=row.deposit_amount,
                        balance=row.balance,
                        row_fingerprint=_fingerprint(statement.account_number, row),
                    )
                    for row in month_rows
                ]
            )
            DonorFinancialDataEntry.objects.bulk_create(
                [
                    DonorFinancialDataEntry(
                        bank_row=bank_row,
                        statement_month=month,
                        s_no=bank_row.s_no,
                        transaction_date=bank_row.transaction_date,
                        cheque_number=bank_row.cheque_number,
                        transaction_remarks=bank_row.transaction_remarks,
                        withdrawal_amount=bank_row.withdrawal_amount,
                        deposit_amount=bank_row.deposit_amount,
                        balance=bank_row.balance,
                    )
                    for bank_row in bank_rows
                ]
            )
    except UploadRejected as exc:
        return _reject(month, file_name, sha, str(exc), user, rows_skipped=skipped, **header)
    except IntegrityError:
        return _reject(
            month, file_name, sha,
            "Some of these bank lines are already saved in another upload, so nothing was saved.",
            user, rows_skipped=skipped, **header,
        )

    return UploadResult(log=log, ok=True)

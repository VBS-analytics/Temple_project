"""Tables for the Financial Data Entry feature.

All three tables only point *to* existing tables (users, payments, expense and
income records). No existing table is changed by this app.
"""
from __future__ import annotations

from decimal import Decimal

from django.conf import settings
from django.db import models
from django.db.models import Q


class UploadStatus(models.TextChoices):
    SAVED = "saved", "Saved"
    REJECTED = "rejected", "Rejected"
    REPLACED = "replaced", "Replaced"


class PaymentLinkType(models.TextChoices):
    CREATED = "created", "Created by Data Entry"
    LINKED = "linked", "Linked to donor's own entry"


class BankStatementUploadLog(models.Model):
    """One row per upload attempt (saved, rejected or later replaced)."""

    statement_month = models.DateField(
        null=True,
        blank=True,
        help_text="First day of the month selected on upload. Null only when the month itself was invalid.",
    )
    file_name = models.CharField(max_length=255, blank=True)
    file_sha256 = models.CharField(max_length=64, blank=True)
    account_number = models.CharField(max_length=64, blank=True)
    period_from = models.DateField(null=True, blank=True)
    period_to = models.DateField(null=True, blank=True)
    rows_in_file = models.PositiveIntegerField(default=0)
    rows_saved = models.PositiveIntegerField(default=0)
    rows_skipped = models.PositiveIntegerField(default=0)
    status = models.CharField(max_length=16, choices=UploadStatus.choices)
    message = models.TextField(blank=True)
    uploaded_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="bank_statement_upload_logs",
    )
    uploaded_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "bank_statement_upload_log"
        ordering = ("-uploaded_at", "-id")
        constraints = [
            # Only one active (saved) upload per month.
            models.UniqueConstraint(
                fields=("statement_month",),
                condition=Q(status="saved"),
                name="uniq_saved_bank_upload_per_month",
            ),
        ]

    def __str__(self) -> str:
        month = self.statement_month.strftime("%m-%Y") if self.statement_month else "?"
        return f"Bank upload {month} ({self.status})"


class BankStatementUpload(models.Model):
    """Raw bank rows exactly as read from the uploaded file. Never edited."""

    upload_log = models.ForeignKey(
        BankStatementUploadLog,
        on_delete=models.CASCADE,
        related_name="rows",
    )
    statement_month = models.DateField(db_index=True)
    s_no = models.PositiveIntegerField()
    transaction_date = models.DateField()
    cheque_number = models.CharField(max_length=64, blank=True)
    transaction_remarks = models.TextField(blank=True)
    withdrawal_amount = models.DecimalField(max_digits=12, decimal_places=2, default=Decimal("0.00"))
    deposit_amount = models.DecimalField(max_digits=12, decimal_places=2, default=Decimal("0.00"))
    balance = models.DecimalField(max_digits=14, decimal_places=2, null=True, blank=True)
    row_fingerprint = models.CharField(max_length=64, unique=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "bank_statement_upload"
        ordering = ("statement_month", "s_no", "id")

    def __str__(self) -> str:
        return f"Bank row {self.s_no} · {self.transaction_date}"


class DonorFinancialDataEntry(models.Model):
    """Working copy of a month's bank rows plus the admin's columns."""

    bank_row = models.OneToOneField(
        BankStatementUpload,
        on_delete=models.CASCADE,
        related_name="entry",
    )
    # Copied from the bank row at upload time.
    statement_month = models.DateField(db_index=True)
    s_no = models.PositiveIntegerField()
    transaction_date = models.DateField()
    cheque_number = models.CharField(max_length=64, blank=True)
    transaction_remarks = models.TextField(blank=True)
    withdrawal_amount = models.DecimalField(max_digits=12, decimal_places=2, default=Decimal("0.00"))
    deposit_amount = models.DecimalField(max_digits=12, decimal_places=2, default=Decimal("0.00"))
    balance = models.DecimalField(max_digits=14, decimal_places=2, null=True, blank=True)

    # Admin columns.
    expense_category = models.CharField(max_length=128, blank=True)
    donor = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        # SET_NULL (not PROTECT) so existing donor-delete behaviour is unchanged.
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="financial_data_entries",
    )
    donor_number = models.PositiveIntegerField(null=True, blank=True)
    donor_name = models.CharField(max_length=255, blank=True)
    other_income_details = models.CharField(max_length=128, blank=True)
    other_income_note = models.CharField(max_length=255, blank=True)
    combined_parent_note = models.CharField(max_length=255, blank=True)

    # Links to the records this row created or verified.
    payment_record = models.ForeignKey(
        "payments.PaymentRecord",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="financial_data_entries",
    )
    payment_link_type = models.CharField(max_length=16, choices=PaymentLinkType.choices, blank=True)
    expense_record = models.ForeignKey(
        "payments.ExpenseRecord",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="financial_data_entries",
    )
    income_record = models.ForeignKey(
        "payments.AdditionIncomeRecord",
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="financial_data_entries",
    )

    updated_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.SET_NULL,
        null=True,
        blank=True,
        related_name="financial_data_entry_updates",
    )
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "donor_financial_data_entry"
        ordering = ("statement_month", "s_no", "id")
        constraints = [
            models.UniqueConstraint(
                fields=("payment_record",),
                condition=Q(payment_record__isnull=False),
                name="uniq_fde_payment_record",
            ),
            models.UniqueConstraint(
                fields=("expense_record",),
                condition=Q(expense_record__isnull=False),
                name="uniq_fde_expense_record",
            ),
            models.UniqueConstraint(
                fields=("income_record",),
                condition=Q(income_record__isnull=False),
                name="uniq_fde_income_record",
            ),
        ]

    def __str__(self) -> str:
        return f"Data entry {self.statement_month:%m-%Y} · S No {self.s_no}"

    @property
    def is_filled(self) -> bool:
        return bool(
            self.expense_category
            or self.donor_id
            or self.other_income_details
            or self.payment_record_id
            or self.expense_record_id
            or self.income_record_id
        )

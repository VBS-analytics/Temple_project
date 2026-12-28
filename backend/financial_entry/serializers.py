from rest_framework import serializers

from .models import BankStatementUploadLog, DonorFinancialDataEntry
from .services import format_month


def mask_account(number: str) -> str:
    number = number or ""
    return f"XXXX {number[-4:]}" if len(number) > 4 else number


class UploadLogSerializer(serializers.ModelSerializer):
    month = serializers.SerializerMethodField()
    account = serializers.SerializerMethodField()
    uploaded_by_name = serializers.CharField(source="uploaded_by.name", read_only=True, default="")

    class Meta:
        model = BankStatementUploadLog
        fields = (
            "id",
            "month",
            "file_name",
            "account",
            "period_from",
            "period_to",
            "rows_in_file",
            "rows_saved",
            "rows_skipped",
            "status",
            "message",
            "uploaded_by_name",
            "uploaded_at",
        )
        read_only_fields = fields

    def get_month(self, obj) -> str:
        return format_month(obj.statement_month)

    def get_account(self, obj) -> str:
        return mask_account(obj.account_number)


class DataEntryRowSerializer(serializers.ModelSerializer):
    kind = serializers.SerializerMethodField()
    link_status = serializers.SerializerMethodField()
    updated_by_name = serializers.CharField(source="updated_by.name", read_only=True, default="")
    donor_phone = serializers.CharField(source="donor.phone_number", read_only=True, default="")

    class Meta:
        model = DonorFinancialDataEntry
        fields = (
            "id",
            "s_no",
            "transaction_date",
            "cheque_number",
            "transaction_remarks",
            "withdrawal_amount",
            "deposit_amount",
            "balance",
            "kind",
            "expense_category",
            "donor_id",
            "donor_number",
            "donor_phone",
            "donor_name",
            "other_income_details",
            "other_income_note",
            "combined_parent_note",
            "payment_record_id",
            "payment_link_type",
            "expense_record_id",
            "income_record_id",
            "link_status",
            "updated_by_name",
            "updated_at",
        )
        read_only_fields = fields

    def get_kind(self, obj) -> str:
        if obj.withdrawal_amount > 0:
            return "withdrawal"
        if obj.deposit_amount > 0:
            return "deposit"
        return "none"

    def get_link_status(self, obj) -> str:
        """'empty' · 'saved' · 'missing' (a value is set but its record was deleted elsewhere)."""
        if obj.donor_id and not obj.payment_record_id:
            return "missing"
        if obj.expense_category and not obj.expense_record_id:
            return "missing"
        if obj.other_income_details and not obj.income_record_id:
            return "missing"
        if obj.donor_id or obj.expense_category or obj.other_income_details:
            return "saved"
        return "empty"

from django.contrib import admin

from .models import BankStatementUpload, BankStatementUploadLog, DonorFinancialDataEntry


@admin.register(BankStatementUploadLog)
class BankStatementUploadLogAdmin(admin.ModelAdmin):
    list_display = ("id", "statement_month", "file_name", "status", "rows_saved", "rows_skipped", "uploaded_by", "uploaded_at")
    list_filter = ("status", "statement_month")
    readonly_fields = [f.name for f in BankStatementUploadLog._meta.fields]


@admin.register(BankStatementUpload)
class BankStatementUploadAdmin(admin.ModelAdmin):
    list_display = ("id", "statement_month", "s_no", "transaction_date", "withdrawal_amount", "deposit_amount", "balance")
    list_filter = ("statement_month",)
    readonly_fields = [f.name for f in BankStatementUpload._meta.fields]


@admin.register(DonorFinancialDataEntry)
class DonorFinancialDataEntryAdmin(admin.ModelAdmin):
    list_display = ("id", "statement_month", "s_no", "transaction_date", "deposit_amount", "withdrawal_amount", "donor", "expense_category", "other_income_details")
    list_filter = ("statement_month",)
    raw_id_fields = ("donor", "payment_record", "expense_record", "income_record", "updated_by", "bank_row")

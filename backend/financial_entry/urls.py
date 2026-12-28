from django.urls import path

from .views import (
    DataEntryListView,
    DataEntryMonthsView,
    DataEntrySaveView,
    DuplicateCheckView,
    PaymentLockUpdateView,
    PaymentLockView,
    StatementUploadView,
)

urlpatterns = [
    path("uploads/", StatementUploadView.as_view(), name="financial-entry-uploads"),
    path("entries/", DataEntryListView.as_view(), name="financial-entry-entries"),
    path("entries/months/", DataEntryMonthsView.as_view(), name="financial-entry-months"),
    path("entries/save/", DataEntrySaveView.as_view(), name="financial-entry-save"),
    path("entries/duplicate-check/", DuplicateCheckView.as_view(), name="financial-entry-duplicate-check"),
    path("payment-lock/", PaymentLockView.as_view(), name="financial-entry-payment-lock"),
    path("payment-lock/<int:donor_id>/", PaymentLockUpdateView.as_view(), name="financial-entry-payment-lock-update"),
]

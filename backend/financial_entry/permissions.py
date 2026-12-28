from rest_framework import permissions

from accounts.access import can_view_expense_tracker, is_read_only_admin
from accounts.models import UserRole

FINANCIAL_ENTRY_ACCESS_DENIED_MESSAGE = (
    "You don't have access for Financial Data Entry, contact other admins."
)


class CanUseFinancialEntry(permissions.BasePermission):
    """Admins who can see the Expense Tracker. Read-only admins may only view."""

    message = FINANCIAL_ENTRY_ACCESS_DENIED_MESSAGE

    def has_permission(self, request, view):
        user = request.user
        if not user or not user.is_authenticated or user.role != UserRole.ADMIN:
            return False
        if not can_view_expense_tracker(user):
            return False
        if request.method not in permissions.SAFE_METHODS and is_read_only_admin(user):
            return False
        return True

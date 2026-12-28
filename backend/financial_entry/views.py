from django.db.models import Count, Q
from django.shortcuts import get_object_or_404
from rest_framework import permissions, status
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.parsers import FormParser, MultiPartParser
from rest_framework.response import Response
from rest_framework.views import APIView

from accounts.access import is_read_only_admin
from accounts.models import DonorProfile, User, UserRole

from .entry_service import SaveRejected, category_options, donor_options, duplicate_hint, save_entries
from .models import BankStatementUploadLog, DonorFinancialDataEntry, UploadStatus
from .permissions import CanUseFinancialEntry
from .serializers import DataEntryRowSerializer, UploadLogSerializer
from .services import UploadRejected, parse_month, process_upload

UPLOAD_LOG_LIMIT = 200


def _month_from_query(request):
    try:
        return parse_month(request.query_params.get("month"))
    except UploadRejected as exc:
        raise ValidationError({"detail": str(exc)})


class StatementUploadView(APIView):
    """GET: upload log (newest first). POST: upload one month's bank statement."""

    permission_classes = (CanUseFinancialEntry,)
    parser_classes = (MultiPartParser, FormParser)

    def get(self, request):
        logs = BankStatementUploadLog.objects.select_related("uploaded_by")[:UPLOAD_LOG_LIMIT]
        return Response(UploadLogSerializer(logs, many=True).data)

    def post(self, request):
        result = process_upload(request.data.get("month"), request.FILES.get("file"), request.user)
        data = UploadLogSerializer(result.log).data
        if result.ok:
            return Response(data, status=status.HTTP_201_CREATED)
        return Response({"detail": result.log.message, "log": data}, status=status.HTTP_400_BAD_REQUEST)


class DataEntryListView(APIView):
    """GET ?month=MM-YYYY → the month's rows, its upload, and the dropdown options."""

    permission_classes = (CanUseFinancialEntry,)

    def get(self, request):
        month = _month_from_query(request)
        upload = (
            BankStatementUploadLog.objects.select_related("uploaded_by")
            .filter(statement_month=month, status=UploadStatus.SAVED)
            .first()
        )
        rows = (
            DonorFinancialDataEntry.objects.filter(statement_month=month)
            .select_related("updated_by")
            .order_by("s_no", "id")
        )
        return Response(
            {
                "month": month.strftime("%m-%Y"),
                "upload": UploadLogSerializer(upload).data if upload else None,
                "rows": DataEntryRowSerializer(rows, many=True).data,
                "donors": donor_options(month),
                **category_options(),
            }
        )


class DataEntryMonthsView(APIView):
    """GET → months that have uploaded rows, newest first: [{month, rows, filled}]."""

    permission_classes = (CanUseFinancialEntry,)

    def get(self, request):
        filled = Q(donor__isnull=False) | ~Q(expense_category="") | ~Q(other_income_details="")
        months = (
            DonorFinancialDataEntry.objects.values("statement_month")
            .annotate(rows=Count("id"), filled=Count("id", filter=filled))
            .order_by("-statement_month")
        )
        return Response(
            [
                {"month": m["statement_month"].strftime("%m-%Y"), "rows": m["rows"], "filled": m["filled"]}
                for m in months
            ]
        )


class DataEntrySaveView(APIView):
    """POST {month, rows: [{id, expense_category, donor_id, other_income_details, other_income_note}]}"""

    permission_classes = (CanUseFinancialEntry,)

    def post(self, request):
        month = request.data.get("month")
        try:
            result = save_entries(month, request.data.get("rows"), request.user)
        except SaveRejected as exc:
            return Response(
                {"detail": exc.message, "errors": {str(k): v for k, v in exc.errors.items()}},
                status=status.HTTP_400_BAD_REQUEST,
            )
        rows = DonorFinancialDataEntry.objects.filter(
            statement_month=parse_month(month)
        ).select_related("updated_by").order_by("s_no", "id")
        return Response({**result, "rows": DataEntryRowSerializer(rows, many=True).data})


class DuplicateCheckView(APIView):
    """GET ?entry_id=&donor_id= → the donor's own matching payment, if any."""

    permission_classes = (CanUseFinancialEntry,)

    def get(self, request):
        try:
            entry_id = int(request.query_params.get("entry_id"))
            donor_id = int(request.query_params.get("donor_id"))
        except (TypeError, ValueError):
            raise ValidationError({"detail": "entry_id and donor_id are required."})
        entry = get_object_or_404(DonorFinancialDataEntry, pk=entry_id)
        return Response({"match": duplicate_hint(entry, donor_id)})


class PaymentLockView(APIView):
    """GET: donor → {locked}; admin → {locks: {donor_id: true}} (only locked donors listed)."""

    permission_classes = (permissions.IsAuthenticated,)

    def get(self, request):
        user = request.user
        if user.role == UserRole.ADMIN:
            locked_ids = DonorProfile.objects.filter(payment_page_locked=True).values_list("user_id", flat=True)
            return Response({"locks": {str(i): True for i in locked_ids}})
        locked = DonorProfile.objects.filter(user=user, payment_page_locked=True).exists()
        return Response({"locked": locked})


class PaymentLockUpdateView(APIView):
    """PUT {locked: bool} — admins (not read-only) set a donor's Lock Payment Page flag."""

    permission_classes = (permissions.IsAuthenticated,)

    def put(self, request, donor_id: int):
        user = request.user
        if user.role != UserRole.ADMIN or is_read_only_admin(user):
            raise PermissionDenied("Only admins can change Lock Payment Page.")
        locked = request.data.get("locked")
        if not isinstance(locked, bool):
            raise ValidationError({"detail": "locked must be true or false."})
        donor = get_object_or_404(User, pk=donor_id, role=UserRole.DONOR)
        DonorProfile.objects.get_or_create(user=donor)
        # .update() so the profile post_save signal (passbook rebuild) isn't triggered for a flag change.
        DonorProfile.objects.filter(user=donor).update(payment_page_locked=locked)
        return Response({"donor_id": donor.id, "locked": locked})

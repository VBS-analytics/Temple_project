"""Read the bank's "OpTransactionHistory" statement export (.xls or .xlsx).

The file has a few header lines (account number, period ...), then a table
whose header row is exactly EXPECTED_HEADERS, then a "Legends" footer.
"""
from __future__ import annotations

import io
import re
from dataclasses import dataclass, field
from datetime import date, datetime
from decimal import Decimal, InvalidOperation

EXPECTED_HEADERS = [
    "S No.",
    "Value Date",
    "Transaction Date",
    "Cheque Number",
    "Transaction Remarks",
    "Withdrawal Amount(INR)",
    "Deposit Amount(INR)",
    "Balance(INR)",
]

FORMAT_ERROR_MESSAGE = (
    "This file is not in the bank statement format. Upload the bank's "
    "transaction history export with the columns: " + ", ".join(EXPECTED_HEADERS) + "."
)


class StatementFormatError(ValueError):
    """The file can't be used; the message is shown to the admin."""


@dataclass
class ParsedRow:
    s_no: int
    transaction_date: date
    cheque_number: str
    transaction_remarks: str
    withdrawal_amount: Decimal
    deposit_amount: Decimal
    balance: Decimal | None


@dataclass
class ParsedStatement:
    account_number: str = ""
    period_from: date | None = None
    period_to: date | None = None
    rows: list[ParsedRow] = field(default_factory=list)


def _norm(value) -> str:
    """Cell value → trimmed text with single spaces."""
    if value is None:
        return ""
    if isinstance(value, float) and value.is_integer():
        value = int(value)
    return re.sub(r"\s+", " ", str(value)).strip()


def _raw_text(value) -> str:
    """Cell value → text as in the file, only trimmed at the ends."""
    if value is None:
        return ""
    if isinstance(value, float) and value.is_integer():
        value = int(value)
    return str(value).strip()


def _read_xls(content: bytes) -> list[list]:
    import xlrd  # imported lazily so the rest of the app works without it

    try:
        book = xlrd.open_workbook(file_contents=content)
    except Exception as exc:  # xlrd raises several error types
        raise StatementFormatError(FORMAT_ERROR_MESSAGE) from exc
    sheet = book.sheet_by_index(0)
    rows: list[list] = []
    for r in range(sheet.nrows):
        values = []
        for c in range(sheet.ncols):
            cell = sheet.cell(r, c)
            if cell.ctype == xlrd.XL_CELL_DATE:
                values.append(xlrd.xldate_as_datetime(cell.value, book.datemode))
            else:
                values.append(cell.value)
        rows.append(values)
    return rows


def _read_xlsx(content: bytes) -> list[list]:
    from openpyxl import load_workbook

    try:
        workbook = load_workbook(io.BytesIO(content), read_only=True, data_only=True)
    except Exception as exc:
        raise StatementFormatError(FORMAT_ERROR_MESSAGE) from exc
    try:
        sheet = workbook.worksheets[0]
        return [list(row) for row in sheet.iter_rows(values_only=True)]
    finally:
        workbook.close()


def _parse_date(value, label: str) -> date:
    if isinstance(value, datetime):
        return value.date()
    if isinstance(value, date):
        return value
    text = _norm(value)
    try:
        return datetime.strptime(text, "%d/%m/%Y").date()
    except ValueError as exc:
        raise StatementFormatError(f"{label}: “{text}” is not a date in dd/mm/yyyy format.") from exc


def _parse_amount(value, label: str, allow_blank: bool = True) -> Decimal | None:
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        amount = Decimal(str(value))
    else:
        text = _norm(value).replace(",", "")
        if text == "":
            if allow_blank:
                return Decimal("0.00")
            return None
        try:
            amount = Decimal(text)
        except InvalidOperation as exc:
            raise StatementFormatError(f"{label}: “{_norm(value)}” is not a valid amount.") from exc
    return amount.quantize(Decimal("0.01"))


def _parse_s_no(value) -> int | None:
    if isinstance(value, bool):
        return None
    if isinstance(value, (int, float)):
        return int(value) if float(value).is_integer() and value > 0 else None
    text = _norm(value)
    return int(text) if text.isdigit() and int(text) > 0 else None


def _find_header(rows: list[list]) -> tuple[int, dict[str, int]]:
    for index, row in enumerate(rows):
        cells = [(col, _norm(v)) for col, v in enumerate(row)]
        non_empty = [(col, text) for col, text in cells if text]
        if [text for _, text in non_empty] == EXPECTED_HEADERS:
            return index, {text: col for col, text in non_empty}
    raise StatementFormatError(FORMAT_ERROR_MESSAGE)


def _read_header_info(rows: list[list], header_index: int, statement: ParsedStatement) -> None:
    for row in rows[:header_index]:
        texts = [_norm(v) for v in row]
        non_empty = [t for t in texts if t]
        if not non_empty:
            continue
        if non_empty[0] == "Account Number" and len(non_empty) > 1:
            match = re.search(r"\d{6,}", non_empty[1])
            if match:
                statement.account_number = match.group(0)
        elif non_empty[0] == "Transaction Date from":
            dates = [t for t in non_empty[1:] if re.fullmatch(r"\d{2}/\d{2}/\d{4}", t)]
            try:
                if len(dates) >= 1:
                    statement.period_from = datetime.strptime(dates[0], "%d/%m/%Y").date()
                if len(dates) >= 2:
                    statement.period_to = datetime.strptime(dates[1], "%d/%m/%Y").date()
            except ValueError:
                pass


def parse_statement(content: bytes, file_name: str) -> ParsedStatement:
    """Parse the whole file. Raises StatementFormatError with an admin-readable message."""
    lower = (file_name or "").lower()
    if lower.endswith(".xls"):
        rows = _read_xls(content)
    elif lower.endswith(".xlsx"):
        rows = _read_xlsx(content)
    else:
        raise StatementFormatError("Only .xls or .xlsx bank statement files can be uploaded.")

    header_index, columns = _find_header(rows)
    statement = ParsedStatement()
    _read_header_info(rows, header_index, statement)

    def cell(row: list, name: str):
        col = columns[name]
        return row[col] if col < len(row) else None

    for row in rows[header_index + 1:]:
        if not any(_norm(v) for v in row):
            continue  # blank spacer row
        s_no = _parse_s_no(cell(row, "S No."))
        if s_no is None:
            # The bank wraps a long remark onto an extra line that has only the
            # remarks cell filled. Join it to the previous row's remarks.
            other_cells = [
                cell(row, name) for name in EXPECTED_HEADERS if name != "Transaction Remarks"
            ]
            continuation = _raw_text(cell(row, "Transaction Remarks"))
            if statement.rows and continuation and not any(_norm(v) for v in other_cells):
                statement.rows[-1].transaction_remarks += continuation
                continue
            break  # end of the table (e.g. the "Legends" footer)
        label = f"Row S No. {s_no}"
        withdrawal = _parse_amount(cell(row, "Withdrawal Amount(INR)"), f"{label}, Withdrawal")
        deposit = _parse_amount(cell(row, "Deposit Amount(INR)"), f"{label}, Deposit")
        if withdrawal < 0 or deposit < 0:
            raise StatementFormatError(f"{label}: amounts can't be negative.")
        if withdrawal > 0 and deposit > 0:
            raise StatementFormatError(f"{label}: has both a withdrawal and a deposit.")
        statement.rows.append(
            ParsedRow(
                s_no=s_no,
                transaction_date=_parse_date(cell(row, "Transaction Date"), f"{label}, Transaction Date"),
                cheque_number=_norm(cell(row, "Cheque Number"))[:64],
                transaction_remarks=_raw_text(cell(row, "Transaction Remarks")),
                withdrawal_amount=withdrawal,
                deposit_amount=deposit,
                balance=_parse_amount(cell(row, "Balance(INR)"), f"{label}, Balance", allow_blank=False),
            )
        )

    if not statement.rows:
        raise StatementFormatError("No transactions were found in this file.")
    return statement

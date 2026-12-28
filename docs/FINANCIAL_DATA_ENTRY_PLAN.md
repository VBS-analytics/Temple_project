# Financial Data Entry: Implementation Plan

Status: built (steps 1–6), awaiting QA (step 7) · Date: 07-12-2026 · Mockup: Financial Data Entry – UI Mockup (claude.ai artifact)

## 1. Goal

Admins stop logging in as donors to type payments. Each month an admin uploads the bank statement, picks a donor (or an expense / income category) against each bank line, and presses Save. The donor's Payment Statement and the Expense Tracker update automatically.

## 2. Decisions already confirmed

| Topic | Decision |
|---|---|
| Sections | Two: **Upload Statement** and **Data Entry**, on one page, as two tabs |
| Upload | Select month (mm-yyyy) → choose file → **Submit** → success popup → upload log below |
| File format | Bank export exactly like `OpTransactionHistory05-10-2026.xls` |
| Columns kept | S No., Transaction Date, Cheque Number, Transaction Remarks, Withdrawal Amount(INR), Deposit Amount(INR), Balance(INR) (Value Date is not kept) |
| Tables | 3 new: `bank_statement_upload_log`, `bank_statement_upload`, `donor_financial_data_entry` |
| Save style | One combined **Save** button that saves changed rows only |
| Donors entering payments | Still allowed. An admin can block it per donor with **Lock Payment Page** (Yes = locked, No = open) on the Donor Details page |
| Expense Tracker | Expense category and Other Income rows also create records in the existing Expense Tracker |
| Other Income Details (D3) | A dropdown of the existing Income Categories, plus an optional free-text note |
| Account check (D5) | An upload from a different bank account than earlier uploads is rejected |
| Combined donors (D6) | Same rule as the Combine Payment page: one payment record on the **main donor**; the combined statement applies it to the parents' dues (section 6.1) |
| Lock toggle location | Admin login → Donor Details ("Donor Management") page, next to Payment Delete (E5). Donors never see or change it |

## 3. User flow

1. **Upload Statement tab**
   - The admin selects the month (e.g. `08-2026`) and the `.xls` file, then presses Submit.
   - The server checks the file, keeps only rows dated in that month, and saves them in `bank_statement_upload`. It copies the same rows into `donor_financial_data_entry` and writes one row in `bank_statement_upload_log`.
   - Popup: "File uploaded and data saved", with the month, rows saved, and rows from other months skipped.
   - A failed upload shows an error popup and writes a log row with status `rejected` and the reason.
2. **Data Entry tab**
   - The admin selects the month. Rows for that month load from `donor_financial_data_entry`; if the month hasn't been uploaded, the tab says so.
   - Per row, the admin fills:
     - **Withdrawal rows:** Expense category.
     - **Deposit rows:** Donor No (dropdown "D31 · Name"; Donor Name fills in automatically), or Other Income Details.
   - Changed rows are highlighted. **Save (n)** saves them in one transaction.
   - Popup lists the donors whose payment statements were updated, and how many expense / income rows were sent to the Expense Tracker.
3. **Results**
   - **Donor rows:** a payment record is created, or linked if the donor already entered it, and that donor's passbook is rebuilt.
   - **Expense rows:** an `ExpenseRecord` is created.
   - **Other income rows:** an `AdditionIncomeRecord` is created.

## 4. Database design

All three tables live in a **new Django app `financial_entry`**. They only *point to* existing tables (foreign keys from the new tables); no existing table gets a new column, apart from the single Lock flag in section 7.

### 4.1 `bank_statement_upload_log` (one row per upload attempt)

| Column | Type | Notes |
|---|---|---|
| id | bigint PK | |
| statement_month | date | First day of the selected month (e.g. 2026-08-01) |
| file_name | varchar(255) | Original file name |
| file_sha256 | char(64) | To spot the same file uploaded twice |
| account_number | varchar(64) | Read from the file's "Account Number" line (masked in UI) |
| period_from / period_to | date, null | From the file's "Transaction Date from … to …" line |
| rows_in_file | int | All transaction rows found |
| rows_saved | int | Rows inside the selected month |
| rows_skipped | int | Rows from other months |
| status | varchar(16) | `saved` · `rejected` · `replaced` |
| message | text | Rejection reason, or summary |
| uploaded_by | FK → accounts.User (SET_NULL) | |
| uploaded_at | timestamptz | auto |

### 4.2 `bank_statement_upload` (raw bank rows, never edited)

| Column | Type | Notes |
|---|---|---|
| id | bigint PK | |
| upload_log | FK → bank_statement_upload_log (CASCADE) | |
| statement_month | date | Copied for fast filtering |
| s_no | int | "S No." from file |
| transaction_date | date | Parsed from dd/mm/yyyy |
| cheque_number | varchar(64) | Usually blank |
| transaction_remarks | text | Exactly as in file |
| withdrawal_amount | numeric(12,2) | 0.00 when blank |
| deposit_amount | numeric(12,2) | 0.00 when blank |
| balance | numeric(14,2) | |
| row_fingerprint | char(64), unique | sha256 of account + date + remarks + withdrawal + deposit + balance. Stops the same bank line being stored twice |

### 4.3 `donor_financial_data_entry` (working copy + admin columns)

| Column | Type | Notes |
|---|---|---|
| id | bigint PK | |
| bank_row | OneToOne → bank_statement_upload (CASCADE) | |
| statement_month, s_no, transaction_date, cheque_number, transaction_remarks, withdrawal_amount, deposit_amount, balance | same as 4.2 | Copied at upload time |
| expense_category | varchar(128), blank | Withdrawal rows only. Values from the existing ExpenseCategory master |
| donor | FK → accounts.User (PROTECT), null | Deposit rows only. This is the **Donor No** |
| donor_number | int, null | Stored copy of `DonorProfile.donor_number` at save time (for reports) |
| donor_name | varchar(255), blank | Stored copy of the donor's name at save time |
| other_income_details | varchar(128), blank | Deposit rows only. An Income Category name from the existing IncomeCategory master (D3) |
| other_income_note | varchar(255), blank | Optional free text; saved as the income record's remarks |
| combined_parent_note | varchar(255), blank | Filled when the payment covers combined parent donors, e.g. "Combined: covers D45, D46". For display only |
| payment_record | FK → payments.PaymentRecord (SET_NULL), null | Payment created or linked by this row |
| payment_link_type | varchar(16), blank | `created` (made by Save) · `linked` (donor's own entry, verified) |
| expense_record | FK → payments.ExpenseRecord (SET_NULL), null | |
| income_record | FK → payments.AdditionIncomeRecord (SET_NULL), null | |
| updated_by | FK → accounts.User (SET_NULL), null | |
| updated_at | timestamptz | auto |

Rules enforced on save:
- A withdrawal row can have only `expense_category`.
- A deposit row can have `donor` **or** `other_income_details`, not both.
- The same existing donor payment can be linked to only one row (unique constraint on `payment_record` when not null).

`SET_NULL` on the links means that if someone deletes the payment or expense elsewhere (for example a donor with Payment Delete access), the row simply shows as "not linked" again. No existing delete logic has to change.

## 5. Backend: upload processing

New file `backend/financial_entry/statement_parser.py`:

1. **File checks**
   - The extension must be `.xls` or `.xlsx`, up to 5 MB.
   - `.xls` is read with `xlrd`; `.xlsx` with `openpyxl`, which is already installed.
2. **Header row.** Find the row whose cells are exactly: `S No.`, `Value Date`, `Transaction Date`, `Cheque Number`, `Transaction Remarks`, `Withdrawal Amount(INR)`, `Deposit Amount(INR)`, `Balance(INR)`. If it isn't found, reject with "File is not in the bank statement format".
3. **Rows.** Read rows below the header while S No. is a number; stop at the "Legends Used…" footer.
   - Dates are parsed as dd/mm/yyyy.
   - Amounts have commas removed and are stored as `Decimal`.
   - Any bad date or amount rejects the whole file and names the row number.
4. **Header info.** Read the account number and period from the top lines, for the log.
   - **Account check (D5).** If an earlier upload was saved, its account number must match this file's. If not, reject with "This statement is for a different bank account". The first upload sets the account.
5. **Month filter.** Keep only rows whose Transaction Date is in the selected month. If none remain, reject with "No transactions for 08-2026 in this file".
6. **Month already uploaded:**
   - If any `donor_financial_data_entry` row for that month has a donor, category, income detail or link, reject with "08-2026 is already uploaded and has entries".
   - Otherwise replace it: mark the old log `replaced`, delete its raw rows and entry rows, then save the new ones.
7. **Save.** Everything is written inside one `transaction.atomic()`: the log row, the raw rows, and the copied entry rows.
8. **Rejections** still write a log row with `status=rejected`, outside the main transaction.

The original file is **not stored**: only its name and hash. Bank files contain other people's details.

## 6. Backend: Save logic (Data Entry)

New file `backend/financial_entry/services.py`, function `save_entries(month, rows, user)`. Everything runs in one `transaction.atomic()`:

For each changed row, compare old values to new values:

**A. Deposit row: donor chosen or changed**
1. **Undo the previous link, if any:**
   - `created` → delete that PaymentRecord.
   - `linked` → only remove the link; the donor's own record is kept.
2. **Look for the donor's own entry.** Search for an existing `PaymentRecord` with the same donor, `status=success`, `registration` empty, the same amount, a `payment_month` within ±3 days of the bank date (or a matching transaction reference), and not linked to another row.
   - Found → link it (`payment_link_type=linked`). Nothing new is created, so there's no duplicate.
   - Not found → create a `PaymentRecord`:
     - `donor` = the chosen donor; `amount` = deposit amount;
     - `status = success`; `registration = null`;
     - `payment_month` = bank transaction date. This is the same way the donor Payment page fills this field today ([PaymentPage.tsx:835](../frontend/src/pages/payments/PaymentPage.tsx)), so the passbook places it in the right month with **no change to passbook code**;
     - `mode` = worked out from the remarks prefix: `UPI/` → upi; `NEFT`, `RTGS`, `MMT/IMPS`, `BIL/INFT`, `BIL/NEFT` → neft; `BY CASH`, `CAM/` → cash; anything else → other;
     - `transaction_reference` = the reference number taken from the remarks (UTR / IMPS ref), or else the first 255 characters of the remarks;
     - `notes` = `Bank statement 08-2026 · S No 5`.
3. **Store** `donor_number` and `donor_name` on the row.

**B. Deposit row: donor cleared.** Undo the link as in A.1.

### 6.1 Combined donors (main donor + parent donors)

How it works today (checked in code):
- **Mapping.** `CombinePaymentMapping` links a main donor to parent donors, active between `effective_from` and `effective_to`.
- **Who pays where.** Main donors pay through the Combine Payment page; the normal Payment Page is hidden for them. That page always saves **one** `PaymentRecord` with `donor = main donor`, whether it covers the main donor's own due or the parents' dues. The parent breakdown goes only into `notes` ([CombinePaymentPage.tsx:474](../frontend/src/pages/payments/CombinePaymentPage.tsx)).
- **Statement.** The combined Payment Statement (main donor's view) and the admin view place the main donor's payments and the active parents' dues on one timeline. That is how a payment on the main donor clears the parents' dues.

Data Entry follows the same rule, without touching any of that code:
- **Main donor in the bank line:** the admin picks the main donor; the payment is saved on the main donor (6A).
  - If the main donor has parents active in the transaction month, the dropdown and the saved row show "Combined: covers D45, D46".
  - The payment `notes` also say so, e.g. `Bank statement 08-2026 · S No 5 · Combined payment (main donor)`.
- **Parent donor picked by mistake** (a donor who is an active parent in the transaction month):
  - The dropdown shows them greyed out as "D45 · Name — paid via main donor D12".
  - Save refuses them with "D45 is combined under D12. Select D12, as on the Combine Payment page."
  - This keeps parents from getting payments in a way the Combine Payment page never creates.
- **Month used.** "Active" is checked against the **bank transaction month**, using the existing `CombinePaymentMapping.is_active_on(date)`, so an old statement follows the mapping valid at that time.
- **Duplicate check.** It runs on the main donor, which is where Combine Payment entries are stored. A main donor who already entered the payment there gets linked, not duplicated.
- **Not affected:** the "clear main donor due before paying for parents" rule. It belongs to the Combine Payment page's input and to `perform_create` when `donor_id` is a parent. Data Entry records actual bank receipts on the main donor, the same as the Combine Payment page does, so that rule doesn't come into play.

**C. Withdrawal row: expense category set, changed or cleared**
- **Set:** create an `ExpenseRecord`:
  - `transaction_date` = bank date; `category` = chosen category; `amount` = withdrawal;
  - `transaction_no` = reference; `remarks` = bank remarks;
  - `notes` = `From Financial Data Entry · 08-2026 · S No 3`; `created_by` = admin.
- **Changed:** update the linked record's category.
- **Cleared:** delete the linked record.

**D. Deposit row: other income set, changed or cleared.** Same as C, using `AdditionIncomeRecord`.

**After commit:** call the **existing** `regenerate_donor_passbook(donor_id)` once for each donor touched (old and new donor). This calls existing code; it doesn't change it.

**Response:** rows saved, the donors updated (number, name, amount, date), and the expense / income counts. The popup is built from this.

## 7. Lock Payment Page

New field on the existing `DonorProfile`: `payment_page_locked = BooleanField(default=False)`.

- **Default `False`.** Every donor keeps today's behaviour until an admin sets Yes.
- **Yes (locked):** the donor's Payment page and Combine Payment page show the form greyed out, with the message *"The temple office records your payments from the bank statement. If a payment is missing, please contact the temple office."*
- **Server-side check:** the payments API refuses a donor's new payment while locked, even if someone bypasses the screen.
- **Admins are never blocked.**

These changes touch existing files. See section 10, items E1–E6.

## 8. Expense Tracker integration

Records created in 6C / 6D are ordinary `ExpenseRecord` / `AdditionIncomeRecord` rows, so they **already appear** in the Expense Tracker with no code change.

Optional protection (needs approval, item E7–E8): mark them **"Data Entry · S No 3"** and make them read-only in the tracker, with an "Edit in Data Entry" link. Without this, an admin could edit such a row in the tracker and it would no longer match the bank line. The link stays, but the values would differ.

## 9. Frontend

**Upload Statement tab**
- Month select (mm-yyyy), file input (.xls/.xlsx), Submit.
- Success / error popup.
- Upload log table: Month, File name, Uploaded by, Uploaded on, Rows saved, Status, Message.

**Data Entry tab**
- **Filters:** month select, and Show (All / Not filled).
- **Counters:** rows, filled, not filled, unsaved.
- **Table:**
  - Read-only bank columns: S No., Transaction Date, Cheque No., Remarks, Withdrawal, Deposit, Balance.
  - Editable columns: Expense category (withdrawals only), Donor No (searchable dropdown), Donor Name (auto), Other Income Details (deposits only).
- **Saving:**
  - Changed rows are highlighted. **Save (n)** button.
  - A warning appears when leaving the page with unsaved changes.
  - Duplicate hint when the chosen donor already entered the same payment.
  - **Combined donors:** a main donor shows "Combined: covers D45, D46". Active parent donors are greyed out with "paid via main donor D12" (section 6.1).
  - **Other Income Details:** an Income Category dropdown plus a small optional note box.
- **Dropdown data** comes from existing read-only APIs: donors (`GET /api/auth/donors/`), expense categories (`GET /api/payments/expense-categories/`), income categories (`GET /api/payments/income-categories/`).

**Who can open it.** Same rule as the Expense Tracker (`can_view_expense_tracker`): admins except the phone numbers hidden from the tracker.
- Read-only admins can view, but Save and Submit are blocked by the existing read-only middleware.

## 10. Files: what is added and what is changed

### 10.1 New files (no effect on existing logic)

| File | Purpose |
|---|---|
| `backend/financial_entry/__init__.py`, `apps.py`, `admin.py` | New app |
| `backend/financial_entry/models.py` | The 3 tables |
| `backend/financial_entry/migrations/0001_initial.py` | Creates the 3 tables |
| `backend/financial_entry/statement_parser.py` | Reads and validates the bank file |
| `backend/financial_entry/services.py` | Upload and Save logic (section 5–6) |
| `backend/financial_entry/serializers.py` | API input / output |
| `backend/financial_entry/views.py` | Endpoints below |
| `backend/financial_entry/urls.py` | Routes |
| `backend/financial_entry/tests.py` (+ `tests/fixtures/sample_statement.xls` with **made-up** data) | Tests |
| `frontend/src/pages/admin/FinancialDataEntryPage.tsx` | Page with the two tabs |
| `frontend/src/pages/admin/financial-entry/UploadStatementSection.tsx` | Tab 1 |
| `frontend/src/pages/admin/financial-entry/DataEntrySection.tsx` | Tab 2 |
| `frontend/src/types/financialEntry.ts` | Types |

New endpoints, all under `/api/financial-entry/`:

| Method | Path | What it does |
|---|---|---|
| POST | `uploads/` | multipart: `month` (MM-YYYY), `file`. Upload and save |
| GET | `uploads/` | Upload log, newest first |
| GET | `entries/?month=MM-YYYY` | Rows for the Data Entry table, with link status |
| POST | `entries/save/` | `{month, rows: [{id, expense_category, donor_id, other_income_details}]}` |
| GET | `entries/duplicate-check/?entry_id=&donor_id=` | Duplicate hint for the dropdown |
| GET | `payment-lock/` | Donor: `{locked: true/false}` for their own account (used by the Payment / Combine Payment pages). Admin: `{donor_id: locked}` for all donors (used by Donor Management) |
| PUT | `payment-lock/<donor_id>/` | Admin only, not read-only admins: `{locked: true/false}`. Sets `DonorProfile.payment_page_locked` |

### 10.2 Existing files: additive only (new lines, no current behaviour changes)

| # | File | Change |
|---|---|---|
| A1 | `backend/temple_backend/settings.py` | Add `'financial_entry'` to `INSTALLED_APPS` |
| A2 | `backend/temple_backend/urls.py` | Add `path('api/financial-entry/', include('financial_entry.urls'))` |
| A3 | `backend/requirements.txt` | Add `xlrd==2.0.1` (needed to read `.xls`); the backend image must be rebuilt |
| A4 | `frontend/src/routes/App.tsx` | Add route `/admin/financial-data-entry`, guarded like `ExpenseTrackerRoute` |
| A5 | `frontend/src/components/AppLayout.tsx` | Add menu item "Financial Data Entry" (shown with the same rule as Expense Tracker) |

### 10.3 Existing files: changes to existing logic (**need your approval**)

| # | File | Change | Why | If not approved |
|---|---|---|---|---|
| E1 | `backend/accounts/models.py` + new migration `accounts/migrations/00xx_donorprofile_payment_page_locked.py` | Add `payment_page_locked` (default False) to `DonorProfile` | Store the Lock flag | No Lock feature |
| ~~E2~~ | ~~`accounts/serializers.py` `DonorProfileSerializer`~~ | **Dropped.** The flag is **not** added to the profile serializers. If it were, `ProfileUpdateSerializer` (which copies its field list) would let donors change it. It is read and written only through the new endpoints in 10.1 (`payment-lock/`) | | |
| ~~E3~~ | ~~`accounts/serializers.py` `ProfileUpdateSerializer`~~ | **Dropped by decision.** Not needed because E2 is dropped: the profile serializers never see the flag. **No change to `accounts/serializers.py`** | | |
| E4 | `backend/payments/views.py`: `PaymentRecordViewSet.perform_create` | At the start: if the user is a donor and their profile is locked, refuse with "Payment entry is locked for your account. Please contact the temple office." | Real enforcement, not just a greyed-out screen | Lock is screen-only |
| E5 | `frontend/src/pages/admin/DonorDetailsPage.tsx` | Add "Lock Payment Page: Yes / No" next to Payment Delete on each donor card. It loads from `GET payment-lock/` and saves with `PUT payment-lock/<donor_id>/` | Admin control | No Lock feature |
| E6 | `frontend/src/pages/payments/PaymentPage.tsx` and `frontend/src/pages/payments/CombinePaymentPage.tsx` | Call `GET payment-lock/`; when locked, disable the form and show the message. Admins are unaffected | Donor sees the lock | Donor sees a form that fails on save |
| E7 | `backend/payments/serializers.py` (`ExpenseRecordSerializer`, `AdditionIncomeRecordSerializer`) + `backend/payments/views.py` (`ExpenseRecordViewSet`, `AdditionIncomeRecordViewSet`) | Add a read-only `source` field; refuse update / delete of a record that came from Data Entry | Keeps the tracker equal to the bank | Rows stay editable in the tracker (section 8) |
| E8 | `frontend/src/pages/admin/ExpensesPage.tsx` | Show the "Data Entry · S No x" label; hide Edit / Delete for those rows; add "Edit in Data Entry" link | Same as E7 | Same as E7 |

No changes are planned to: passbook / payment-statement logic (`payments/services.py`), dues generation, CHRT / recurrence code, combined-payment mapping, pooja modules, reports, or the donor Payment Statement page.

### 10.4 Existing issues found while planning (not part of this work; your call)

1. **Donors can switch on their own access flags.** `ProfileUpdateSerializer` (used by `PUT /api/auth/profile/`) lets a donor set `pooja_registration_access` and `payment_delete_access` on themselves. **Decision: leave as is** (no change to the donor profile edit). This does not affect the new lock, which isn't in that serializer.
2. **Bank and donor files are committed to git:** `Financial_Data_Entry_Sheet/`, `account_statement/*.xls`, SQL dumps, `.env.production`.
3. **Open password reset:** `/api/auth/reset-password/` resets any account without OTP. This matters more once Data Entry can move money between donor statements.

## 11. Decisions still needed

| # | Question | Suggestion |
|---|---|---|
| D1 | Lock Payment Page | **Approved:** E1, E4, E5, E6. E2 and E3 dropped; lock handled via `payment-lock/` endpoints |
| D2 | Read-only Data Entry rows in the Expense Tracker | **Approved:** E7, E8 |
| D3 | Other Income Details | **Decided:** dropdown of Income Categories + optional note |
| D4 | Duplicate match window for donor-entered payments | **Decided:** same donor, same amount, ±3 days or same reference |
| D5 | Account number check on upload | **Decided:** reject a different account |
| D6 | Shared / combined deposits | **Decided:** follow the Combine Payment rule: payment on the main donor (section 6.1) |

## 12. Build order

1. **Backend app + tables + parser.** Upload endpoint and log, tested with the sample file locally (not committed).
2. **Frontend Upload tab** (route, menu, popup, log).
3. **Backend Save logic** (payments, duplicate linking, expenses / income, passbook rebuild) + tests.
4. **Frontend Data Entry tab.**
5. **Lock Payment Page** (E1–E6), after approval.
6. **Expense Tracker read-only rows** (E7–E8), after approval.
7. **QA on a copy of the live database** (restore the latest backup into the dev stack), then deploy.

## 13. Testing

- **Parser:**
  - correct file → rows;
  - wrong headers → rejected;
  - legend footer ignored;
  - bad date or amount → rejected with the row number;
  - only selected-month rows kept;
  - no rows for the month → rejected.
- **Upload rules:**
  - same month with entries → rejected;
  - same month without entries → replaced;
  - same bank line never stored twice.
- **Save:**
  - donor set → one success payment with the bank date; passbook shows it in that month;
  - donor changed → old payment removed, new one created; both passbooks rebuilt;
  - donor cleared → payment removed;
  - donor already entered the payment → linked, not duplicated; clearing keeps the donor's record;
  - expense / income set, changed, cleared → tracker records follow;
  - withdrawal + donor, or deposit + both donor and income → validation error;
  - combined: main donor picked → one payment on the main donor; the main donor's combined statement shows the parents' dues cleared, the same as a Combine Payment page entry;
  - combined: active parent picked → refused with the main donor's name; a parent whose mapping ended before the transaction month → allowed;
  - upload from a different account number → rejected;
  - read-only admin → blocked.
- **Lock:**
  - locked donor POST to `payments/records/` → 403;
  - unlocked → works as today;
  - admin → works;
  - donor `PUT payment-lock/<id>/` → 403;
  - donor `PUT /api/auth/profile/` with `payment_page_locked` → field ignored (it isn't in that serializer).
- **Regression:** the existing backend suite must show no new failures (it already has 62 failures and errors before this work; compare before and after).

## 14. Deploy and rollback

- **Before deploying:** take a database backup (`pg_dump`).
- **Deploy:** run the migrations: one new app and one new column on `DonorProfile`.
- **Rollback:**
  - remove the menu item and route;
  - the new tables can stay unused or be dropped;
  - `payment_page_locked` defaults to False, so leaving it in place changes nothing.
  - Payments already created by Data Entry are normal payment records with `notes` starting "Bank statement", so they can be found and reviewed.

## 15. Build notes (07-12-2026)

- Save logic lives in `backend/financial_entry/entry_service.py` (upload stays in `services.py`).
- `GET entries/?month=` also returns the dropdown data (donors with combined info, active expense categories, income categories), so the page needs no other API.
- Passbooks: Save runs inside the existing `passbook_regeneration_guard`, then calls `regenerate_donor_passbook(donor_id, ensure_dues=False)` once per touched donor after commit (same as the existing payment signals).
- Lock toggle uses `.update()` on `DonorProfile`, so the profile post_save signal (passbook rebuild) is not triggered by a lock change.
- Payment page: only the "Complete Payment" form is locked; "Record Donation" (public donations, not payment records) is unchanged.
- Extra frontend files: `financial-entry/shared.ts`, `PaymentLockToggle.tsx`, `paymentLock.tsx`, `DataEntrySourceTag.tsx`.
- Expense Tracker link "Edit in Data Entry" opens `/admin/financial-data-entry?month=MM-YYYY` on the Data Entry tab.
- Tests: `financial_entry` 35 tests pass; full suite unchanged versus baseline (31 failures / 32 errors, all pre-existing).

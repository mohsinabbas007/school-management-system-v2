# Phase 7 — Fee screens, admission form, prints, premium pages

Phase 7 adapts the screens Mohsin sent from another school app
("The Brilliant Minds School") to OUR data model and fee engine.
Nothing from the other school's data was copied: its Bank IBAN
(PK36SCBL0000001123456702) must never be used — our school's IBAN is
unknown and the field is empty until Mohsin enters it in Settings.
Every visual item was verified in a real headless browser (Playwright)
against the production build, including print-media screenshots — the
Phase 5 lesson (curl 200 is not browser evidence) applies throughout.

## 1. Student fee account page (the reference's fee screen)

New page `apps/web/src/app/(app)/students/[id]/fees/page.tsx`,
linked from the student profile ("Fee account") and the invoice page.

- **Select Month panel** — month picker (defaults to the current
  month), Manual Class Change selector, editable components
  (Monthly Fee, Admission Fee, Books Fee, Uniform Fee, Sports Fund,
  Discount), Arrears (read-only, derived from earlier months'
  outstanding), Total Fee, Net Payable for the month, Outstanding
  total, the month's invoice number + status, and a green
  **Mark as Paid** button.
- **Full Fee History panel** — year selector (from the student's
  enrolments) and a MONTH / PAYABLE AMOUNT / STATUS table; clicking a
  month loads it into the Select Month panel. Totals below: Total Paid
  and Total Pending.
- **Action buttons** — Send via WhatsApp (green, wa.me link to the
  father's WhatsApp — else the primary guardian's — with a prefilled
  fee summary), Print Full History (purple), Print Receipt (purple),
  Save Changes (blue).

**How it maps to the existing fee engine (unchanged).** The fee
engine — fee structures + invoices + payments, derived balances,
idempotency, audit log — was NOT rebuilt and no amount semantics
changed. The month's components are a *view* over invoice line items
(`componentsFromInvoice` / `componentsFromStructure` in
`apps/web/src/lib/fees.ts`, mapping documented there): tuition/exam
lines → Monthly Fee; lines whose description mentions admission /
books / uniform / sports → those components; negative lines →
Discount; late-fine lines stay visible as a read-only Fines component
so the panel total always reconciles with the invoice total;
inventory lines (books + uniform bundled in one description) go to
Books Fee unless they mention only uniform — the full breakdown stays
on the invoice page.

- **Save Changes**: if the class changed, it calls the existing
  `updateEnrollment` (a real enrolment transfer — it affects *future*
  invoices, never the month's invoice that already exists; the panel
  says so). If the month has no invoice, it generates one *for this
  student only* (new per-student mode of `generateInvoices`,
  idempotent). Then each component's delta vs. the invoice is posted
  as an audited adjustment line via `addInvoiceItem` — a bigger
  discount is a negative line (now allowed, see §5). Saving twice
  with the same values posts nothing.
- **Mark as Paid** records a payment for the month's outstanding
  amount with the chosen method, using the existing
  `recordPayment` (fresh idempotency key per call + audit + receipt).
  It is disabled when the month is paid in full or the invoice is
  paid/void; Save Changes is blocked on paid/void invoices too.
- **Manual Class Change** is deliberately *not* a per-month override:
  our model has one enrolment per year and invoices are tied to the
  enrolment, so a class change is an enrolment transfer, not a
  month-scoped label. The reference's "Manual Class Change" that
  relabels one month's invoice would break enrolment history.
- Read-only roles (Teacher/Student/Parent) see the same panels
  without Save / Mark as Paid / WhatsApp; Print Full History stays
  available to them for their own records.

## 2. Fee History Report (print)

Print view on the fee page ("Print Full History"): `PrintHeader`
(school logo + name + contact), "Fee History Report" title, student
details block (name, student ID, class/section, father's name,
admission date, report year), monthly table MONTH / CLASS / MONTHLY /
PAYABLE / STATUS, Total Paid Amount / Total Pending Amount,
"Generated on" date. Verified in print media: school header, all
rows, totals, no sidebar, no buttons.

## 3. Three-copy fee receipt + Bank IBAN settings

- New shared component `apps/web/src/components/fees/three-copy-receipt.tsx`:
  School Copy / Student Copy / Bank Copy side by side on one A4
  page, each with school header (logo + name + contact), Student ID,
  Date, Bank IBAN, student name / class / father's name, "Fee for
  Month", description/amount table, Net Payable, Status, Outstanding,
  Student/Parent + Accountant signature lines. Browser-print only;
  the single-receipt PDF download is untouched.
- Wired into the fee page ("Print Receipt") and the invoice detail
  page ("Print receipt (3 copies)"). On the invoice page the screen
  content is hidden on paper while the receipt prints
  (`.printing-receipt` in `globals.css`); the invoice's own
  "Print invoice" button is unchanged.
- Bank details: `SchoolSettings` gained nullable `bankName`,
  `accountTitle`, `bankIban` (migration
  `20261209171005_phase7_admission_fee_fields`); Settings page has a
  "Bank details" card, empty by default, with a note that only the
  school's own IBAN belongs there. The IBAN appears on the receipt
  (and in the pdf-lib receipt PDF's "Bank details" block, added in
  checkpoint 1) **only when set**. The public settings endpoint does
  NOT expose bank details (e2e-asserted).
- **Note: bank details are stored as plain settings for now.**
  At-rest encryption of bank details is a known open follow-up (same
  as the Module 6 bank-details note for teachers).

## 4. Admission form (redesigned like the reference)

`apps/web/src/components/students/student-form.tsx` rewritten into
three grouped sections, with the new-student page retitled
"New Student Admission":

- **Student Details** — name, gender, DOB, place of birth, religion,
  blood group, email, phone, Upload Student Photo (existing Phase 2
  upload, kept).
- **Parent & Contact** — guardian rows (name, relationship, ID card /
  CNIC, email, WhatsApp, phone, occupation, primary / allowed-to-pick-
  up / create-login checkboxes) + Home Address. The WhatsApp/CNIC/
  email labels follow the row's relationship ("Father WhatsApp" for a
  father, "Mother WhatsApp" for a mother) — one WhatsApp number per
  guardian, stored on the guardian row. The reference's separate
  "Mother WhatsApp" field is therefore the mother's own guardian row;
  the section explains this.
- **Academic & Fee Details** — auto admission no., class, section,
  admission date, roll no., Monthly Fee (PKR, prefilled from the
  class fee structure's mandatory total), Discount Amount (PKR),
  Discount %, Admission Fee, Books Fee, Uniform Fee, Sports Fund,
  Other Charges, Transport Route, Previous School, Reference/Remarks.
- Buttons: **Save Admission** (blue), **Print Form** (prints a clean
  admission summary with signature lines), **Send on WhatsApp**
  (green wa.me link with the admission summary; disabled with a hint
  until a guardian WhatsApp number is entered), Cancel.
- **Campus: deliberately omitted.** The school is single-campus and
  there is no campus model; a field with nowhere to store its value
  would silently drop what the admin typed. (Noted in a code comment
  on the form.)
- **New fields** (migration above, all nullable): `Student.religion`,
  `placeOfBirth`, `previousSchool`, `transportRoute`, `remarks`;
  `Guardian.cnic`, `whatsapp`. `Guardian.canPickup` already existed
  (default true) and the profile guardian card already showed
  "Allowed to pick up" — no model change was needed for that item.
  The profile page now also shows the new student fields, and the
  guardian card shows CNIC + WhatsApp; the edit page exposes the new
  student fields; the profile's Add-guardian form has CNIC + WhatsApp.

**Admission-time money flow (nothing silently dropped).** After the
student is created: a discount is created *before* the first invoice
is generated (FIXED amount, or PERCENT; a Monthly Fee lower than the
structure total becomes a FIXED discount for the difference, reason
"Monthly fee adjustment (admission)"); one-time charges (Admission /
Books / Uniform / Sports / Other > 0) and a higher monthly fee are
added as line items on the first invoice for the admission month,
generated per-student. Discount amount and discount % cannot both be
entered (% must be 1–100). Any step that fails is collected into a
warnings list shown on the success card (the new-student page accepts
`onDone(result, warnings)`), and the success card also has a
Send-on-WhatsApp button. The photo upload is best-effort after
creation, as before.

## 5. Fee engine changes (small, targeted)

- `generateInvoices` accepts an optional `studentId`: it resolves
  the student's ACTIVE enrolment in the year (400 when not enrolled,
  400 when the given class differs from the enrolment's class) and
  generates only that student's invoice. Class-wide generation is
  unchanged.
- `addInvoiceItem` accepts negative FEE lines (`@NotEquals(0)`
  instead of `@Min(1)`): a line may not be zero, and the new total
  must not fall below already-posted payments. This is what lets the
  fee screen post discount adjustments without touching the engine.
- `receipt-pdf.service.ts` renders a "Bank details" block only when
  an IBAN is set (checkpoint 1).

## 6. WhatsApp (wa.me, no Business API)

New shared helpers in `packages/shared/src/index.ts`:
`normalizeWaNumber` (Pakistani mobiles 03XX… → 92…, strips
+/spaces/dashes, tolerates a 00 prefix; null for unusable numbers),
`buildWaLink`, `feeWhatsAppMessage`, `admissionWhatsAppMessage`
(the monthly-fee line is omitted when no fee is known). There is no
WhatsApp Business API integration and none was built — wa.me deep
links are the honest lightweight approach, and the doc/messages say
so. Unit-tested (`apps/api/src/common/whatsapp.spec.ts`).

## 7. Print discipline audit

- **New rule** `.print-hidden-col` (`globals.css`, print media):
  applied to the `<th>` *and* `<td>` of the Actions column on all 14
  list tables (users, students, student documents, classes, fees,
  results, teachers, expenses, expense categories/vendors, inventory,
  purchases, sales, syllabus). This closes the known Phase 5 gap
  (Actions columns leaked "View / Void" links into printouts).
- **Headers that leaked**: the screen headers of the test-reports,
  teacher-profile and inventory-reports pages were not `no-print`
  (their buttons printed); the payroll-run page's action buttons +
  notice printed — all fixed. The new-student page's `PageHeader`
  printed above the admission form — wrapped in `no-print` (the
  print view has its own PrintHeader).
- **Payslip date fix (found by this audit)**: payment dates rendered
  as raw ISO timestamps ("2026-12-09T16:16:00.727Z") on the printed
  salary slip; now formatted "09 Dec 2026".
- Verified in print media with bounding-rect visibility checks
  (computed `display` is *not* a valid visibility check — it ignores
  ancestor `display: none`): fee history report, 3-copy receipt
  (fee page + invoice page), admission form print, student + fee
  lists (Actions hidden), attendance report (with a class selected),
  expense report, report card (Mid-Term), salary slip, inventory
  invoice — no sidebar, no topbar, no buttons, no filters, no forms,
  no empty action columns in any of them.

## 8. Premium pages

Touched pages restyled to the Phases 4–6 language (card headers with
icon chips + tinted title bars, section headers, consistent buttons):
fee account (two-panel layout like the reference), admission form
(three grouped cards), student profile (Fee account button), invoice
page (purple receipt button + Fee account link), Settings (Bank
details card). Light + dark verified on the fee page (1280px and
380px, no horizontal overflow).

## What was adapted vs. the reference, and what was deliberately not built

| Reference item | What we did |
|---|---|
| Fee screen panels + 4 buttons | Built as §1, on the existing fee engine |
| Manual Class Change | Enrolment transfer (affects future invoices), not a per-month relabel — the model has one enrolment per year |
| Fee History Report print | Built as §2 |
| 3-copy receipt with Bank IBAN | Built as §3; IBAN empty by default, never the other school's |
| Admission form sections + fields | Built as §4; campus omitted (single-campus, no model); mother WhatsApp = the mother's own guardian row |
| Guardian "Allowed to pick up" | Already existed (`canPickup`); shown on profile + fee page |
| WhatsApp buttons | wa.me deep links, no Business API (none exists) |
| Print only necessary things | Audit §7 |
| Premium pages | §8 |

## Verification

- Unit: **356/356** (was 348; +8 WhatsApp helpers).
- E2E (runInBand): **197/197** (was 192; +1 students, +3 fees,
  +1 settings). New tests: admission with Phase 7 fields incl.
  PATCH update; per-student invoice generation (one student only,
  idempotent, wrong-class/unknown-student 400); negative adjustment
  lines (applies, zero rejected, below-paid rejected); receipt PDF
  shows the IBAN only when set (fake test IBAN
  `PK00TEST0000000000000000`); bank settings round-trip + IBAN never
  in public settings. Two downstream expectations were updated
  honestly: the collections report `invoiceCount` 3 → 4 (the
  per-student test adds a January invoice; the report counts every
  non-void invoice in the year) and the Phase 7 students test was
  placed last so count-based tests above it are unaffected.
- Root typecheck clean (API + web); web ESLint clean over all of
  `src`; `nest build` and `next build` pass.
- Boot smoke test (production builds, seeded DB): API health live/
  ready ok; dashboard summary 12 students, 3 teachers, Dec fees
  collected 122500 / pending 126900, expenses 50000, 2 defaulters,
  today 2 present / 2 late / 8 unmarked; public settings Qaid E Azam
  Model School / PKR / Asia/Karachi / hasLogo true.
- Browser (Playwright, headless Chromium, production build):
  fee account page (panels, buttons, wa.me link to
  `wa.me/923000000001` with prefilled fee summary, 3 history rows);
  fee history print; 3-copy receipt print (3 copies, School/Student/
  Bank, Net Payable Rs 149.00, Outstanding Rs 99.00, signatures);
  admission form (3 sections, guardian fields incl. Mother WhatsApp
  after adding a mother row) + print (entered name "Zain Ali", no
  inputs, no leaked header); student profile (Fee account link,
  pick-up line); invoice page (3-copy receipt button, fee account
  link, receipt print hides the invoice screen); settings Bank
  details card; fee page dark mode + 380px (no overflow); print
  spot checks (§7). Screenshots in `/tmp/pw7/` (not committed).
- Still not verified: live browser click-through of the Render app,
  Docker Compose (no Docker in this workspace).

## Still needed from Mohsin

- The school's real **Bank IBAN** (Settings → Bank details) if he
  wants it printed on receipts. The reference IBAN belongs to the
  other school and must never be entered.
- **Admin password change** — still not confirmed; the default is
  public in the GitHub README. Since Phase 3 the change sticks.
- Real PKR fee amounts per class, subjects for Play-Group / Nursery /
  K-G / Class-7–10, real holidays — unchanged from before.

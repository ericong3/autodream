# AutoDream — how to work with Eric

AutoDream is the user's car dealership app (used car + garage). Live: https://autodream.vercel.app
The user (Eric) is a director of the company. He is not a programmer.

## Talking
- Simple, short English. No jargon. Say "payslip", "pay", "transfer", never "bill" for staff pay.
- Talk first: restate what you understood and get a "yes" before building anything new.
- Make a mock-up (HTML in the scratchpad, opened in the browser) when the look is not settled.
- Stay on the current goal. Park side topics; don't propose extra builds unless asked.

## Safety
- Never delete, cancel or overwrite real data without an explicit "yes" to the exact list.
- In the live app, only look. Never press Save, Confirm, Undo, Approve or Pay on real data without a "yes".
- The bank date wins: records are keyed in after the money moves.
- All pay goes through the payslip; Pay must equal the payslip total.

## SQL
- The user runs all SQL himself in the Supabase SQL editor.
- Write it to a .sql file, copy it to the clipboard and open it in Notepad:
  `Get-Content $f -Raw | Set-Clipboard; Start-Process notepad.exe $f`
- Rehearse risky SQL first (PGlite 0.4.6), and give read-only SQL when you only need to look.

## Building
- App screens: few words, numbers, one action per row. No explanation paragraphs.
- Look (whole app, every new or changed screen): minimal LIQUID GLASS — black background with a soft gold
  glow behind, frosted glass panels (blur + saturate, thin white edge, shine on the top edge, big rounded
  corners), big light-weight numbers, one short word per label, gold #EAB820 only for the main action,
  small status dots (green done / orange waiting / red problem). Easy to understand at a glance.
  Show phone AND computer.
- Before saying done: `npm test`, `npm run build`, and the browser test for the page if there is one
  (e.g. `node tests/payroll-ui.browser.mjs`).
- Commit and push to master; wait for Vercel to be READY; then check the live page in
  Claude in Chrome (hard refresh first, look only) and say what you saw.
- Some files use CRLF line endings: keep them as they are.

## Parked list — remember and remind
@PARKED.md
- PARKED.md holds everything Eric skipped, left for later, or still has to answer.
- When Eric says "later", "skip", "leave it", or a side topic is parked: add a dated line to PARKED.md right away.
- At the start of every new chat: show the parked list in a few short lines, then ask what to do today.
- When an item is done or Eric drops it: remove the line.
- When Eric says "remember this": save it in memory (or CLAUDE.md if it is a rule).

## The app — main screens (used car, Director view)
Dashboard · Inventory (stock, coming soon, pending delivery, pending disbursement) · Delivered (#/history:
money steps, dealer step, disbursement) · Accounting (#/finance: bills and money due, books, every entry) ·
Bank check · Payroll (Used car / Garage / Director cards, payslips, Bonus campaigns) · Team · Investor accounts ·
Dealer accounts · Consignment · Data (dealers, workshops, suppliers, bankers…) · Claims · Instructions ·
Leads & Loan · Quotations · Commission · Calendar. Garage side lives under #/garage.
Salesmen and admins see fewer screens. Read the screen's code before changing it; keep its look.

## Every function must be linked — check before building, test after
One action in the app = one story everywhere. When Eric asks for a function, first list in plain words
what it touches, and get his yes:
- **Car** — cost, sale, profit, status on the car page and Delivered.
- **Books** — a books entry (journal) with the right accounts, same amount and the bank date.
- **Bank** — the bank movement / Bank check line it matches.
- **Pay** — the person's payslip for that month (commission, salary, allowance, bonus).
- **Money due** — bills to pay / money to collect, investor and dealer accounts.
- **Undo / delete / edit** — must reverse ALL of the above: books entry voided, bank line freed,
  payslip and money due back to before. Nothing left half done. Changing an amount changes it everywhere.
- **Locked months** — a paid or locked month can't be changed by accident.
Tests must check the links (e.g. save → books entry made; Undo → entry voided, amount gone).
After going live, check in Chrome that each linked screen shows the change (look only).
If a link is missing in an old function, say so and add it to PARKED.md — don't fix it unasked.

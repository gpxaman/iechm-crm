# IECHM CRM

Internal CRM and billing for IECHM Technology Private Limited. Runs on this PC only.

## Start

Double-click **Start CRM.bat**, keep the window open, and use http://localhost:4321.
(First time on another PC: install Node.js 24 or newer, then run `npm install`.)

## Before the first real invoice

In **Settings**: add bank details (INR and foreign), LUT ARN if you export without IGST,
signatory name, and default terms. Check the GST treatment and the numbering with your CA.

## Billing rules

- A draft has no number and can be edited or deleted. **Issue** assigns the number and locks it.
- Issued documents are cancelled, not deleted, so the number series has no gaps.
- Numbers restart each April: `IECHM/26-27/001` (tax invoice), `IECHM/PI/26-27/001`, `IECHM/QT/26-27/001`.
- Quotation → pro forma → invoice. Advances on a pro forma carry to the invoice.
- Tamil Nadu clients get CGST + SGST, other states IGST, clients outside India an export invoice.
- Credit and debit notes are not built yet.

## Google Drive

Install Google Drive for desktop, sign in, create a folder such as `IECHM CRM` in My Drive, and paste
its full path into Settings. Each client gets a folder under `Clients/` with `Documents/` (uploads),
`Quotations/`, `Pro forma invoices/` and `Invoices/`. Database backups go to `Backups/`. The live
database stays on this PC. PDFs are copied when a document is issued or cancelled (not for drafts),
so later payments do not change the Drive copy.

## Your data

Everything is in the `data` folder: `crm.db`, attached files, and a daily database backup
(last 30). Those backups sit on the same disk and do not include attached files, so copy the
whole `data` folder to a cloud drive or USB stick regularly.

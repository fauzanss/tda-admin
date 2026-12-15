import Image from "next/image";
import { Fragment, Suspense } from "react";

import { ExportExcelButton } from "@/app/admin/documents/ExportExcelButton";
import { PrintButton } from "@/app/admin/documents/PrintButton";
import { DocumentLocale, DocumentType, SuratJalanKind } from "@/generated/prisma/client";
import { getDocumentStrings, getSphClosingText } from "@/lib/document-i18n";
import { getDocumentQrDataUrl, getRequestUrlForPath } from "@/lib/document-verify-qr";
import { getDocumentPreviewPath } from "@/lib/document-paths";
import { getBillingPhaseLabel } from "@/lib/billing-phase";
import { formatCurrency, formatCurrencyAmount, formatLongDate, parseNotes } from "@/lib/documents";
import { buildDocumentPrintFileName } from "@/lib/print-file-name";
import { prisma } from "@/lib/prisma";
import { notDeleted } from "@/lib/soft-delete";
import { groupSphItems } from "@/lib/sph-item-grouping";

function renderBulletLines(text: string) {
  return parseNotes(text).map((line, index) => (
    <div key={`${index}-${line}`}>- {line}</div>
  ));
}

function formatDateDDMMYYYY(date: Date) {
  const day = String(date.getDate()).padStart(2, "0");
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const year = date.getFullYear();
  return `${day}/${month}/${year}`;
}

/** Strip "Yth." / "Yang Terhormat" from stored name so salutation prefix is not duplicated. */
function sphNameForSalutation(name: string | null | undefined): string {
  if (!name?.trim()) {
    return "-";
  }
  const original = name.trim();
  const stripped = original.replace(/^(Yth\.|Yth|Yang Terhormat)[.\s,]*/iu, "").trim();
  return stripped || original;
}

function renderAddress(name?: string | null, address?: string | null) {
  return (
    <>
      <div>{name || "-"}</div>
      {(address || "-")
        .split("\n")
        .filter(Boolean)
        .map((line, index) => (
          <div key={`${line}-${index}`}>{line}</div>
        ))}
    </>
  );
}

function renderBulletList(text: string, className?: string) {
  const points = parseNotes(text);

  if (points.length === 0) {
    return null;
  }

  // Prefer explicit "- " markers: Tailwind preflight sets list-style: none.
  if (points.length === 1) {
    return <div className={className}>{points[0]}</div>;
  }

  return (
    <div className={className}>
      {points.map((point, idx) => (
        <div key={`${idx}-${point}`}>- {point}</div>
      ))}
    </div>
  );
}

function renderDescription(type: string, description: string) {
  if (type === "PERFORM_INVOICE" || type === "INVOICE") {
    const points = parseNotes(description);
    if (points.length === 0) {
      return null;
    }
    if (points.length === 1) {
      return <div>{points[0]}</div>;
    }

    const [title, ...rest] = points;
    return (
      <div>
        <div>{title}</div>
        {rest.map((point, idx) => (
          <div key={`${idx}-${point}`}>- {point}</div>
        ))}
      </div>
    );
  }

  return <div>{description}</div>;
}

function renderDetail(type: string, detail?: string | null) {
  if (!detail) {
    return null;
  }

  if (type === "SPH" || type === "PERFORM_INVOICE" || type === "INVOICE") {
    return renderBulletList(detail, "line-detail");
  }

  return <div className="line-detail whitespace-pre-line">{detail}</div>;
}

function documentNumberLabel(type: DocumentType, t: ReturnType<typeof getDocumentStrings>) {
  if (type === "INVOICE" || type === "PERFORM_INVOICE") {
    return t.invoiceNo;
  }
  if (type === "PURCHASE_ORDER") {
    return t.poNo;
  }
  if (type === "SURAT_JALAN") {
    return t.deliveryNoteNo;
  }
  return t.number;
}

export async function DocumentPreviewView({
  type,
  id,
}: Readonly<{
  type: DocumentType;
  id: string;
}>) {
  const company = await prisma.companyProfile.findFirst();
  const document =
    type === "INVOICE"
      ? await prisma.invoice.findFirstOrThrow({
          where: { id, ...notDeleted },
          include: { items: { orderBy: { sortOrder: "asc" } } },
        })
      : type === "PERFORM_INVOICE"
        ? await prisma.performInvoice.findFirstOrThrow({
            where: { id, ...notDeleted },
            include: { items: { orderBy: { sortOrder: "asc" } } },
          })
      : type === "PURCHASE_ORDER"
        ? await prisma.purchaseOrder.findFirstOrThrow({
            where: { id, ...notDeleted },
            include: { items: { orderBy: { sortOrder: "asc" } } },
          })
        : type === "SURAT_JALAN"
          ? await prisma.suratJalan.findFirstOrThrow({
              where: { id, ...notDeleted },
              include: { items: { orderBy: { sortOrder: "asc" } } },
            })
          : await prisma.sph.findFirstOrThrow({
              where: { id, ...notDeleted },
              include: { items: { orderBy: { sortOrder: "asc" } } },
            });

  const locale = (document.locale ?? "ID") as DocumentLocale;
  const suratJalanKind =
    type === "SURAT_JALAN" && "kind" in document
      ? (document.kind as SuratJalanKind)
      : null;
  const t = getDocumentStrings(locale, type, suratJalanKind);
  const lines = document.items;
  const total = lines.reduce(
    (sum, line) => sum + Number(line.quantity) * Number(line.unitPrice),
    0,
  );
  const notePayload =
    "notes" in document
      ? document.notes
      : null;
  const offerNotes =
    Array.isArray(notePayload)
      ? notePayload
      : notePayload &&
          typeof notePayload === "object" &&
          !Array.isArray(notePayload) &&
          Array.isArray((notePayload as Record<string, unknown>).offerNotes)
        ? ((notePayload as Record<string, unknown>).offerNotes as unknown[]).map((item) =>
            String(item),
          )
        : [];
  const additionalNotes =
    notePayload &&
      typeof notePayload === "object" &&
      !Array.isArray(notePayload) &&
      Array.isArray((notePayload as Record<string, unknown>).additionalNotes)
      ? ((notePayload as Record<string, unknown>).additionalNotes as unknown[]).map((item) =>
          String(item),
        )
      : [];
  const referencePoNumber = "referencePoNumber" in document ? document.referencePoNumber : null;
  const referenceBastSjNumber = "referenceBastSjNumber" in document ? document.referenceBastSjNumber : null;
  const billingPhase = "billingPhase" in document ? document.billingPhase : null;
  const taxInvoiceNumber = "taxInvoiceNumber" in document ? document.taxInvoiceNumber : null;
  const subject = "subject" in document ? document.subject : null;
  const billToName =
    "billToName" in document
      ? document.billToName
      : "orderToName" in document
        ? document.orderToName
        : "recipientName" in document
          ? document.recipientName
          : null;
  const billToAddress = "billToAddress" in document ? document.billToAddress : "orderToAddress" in document ? document.orderToAddress : null;
  const deliveredToName =
    "deliveredToName" in document
      ? document.deliveredToName
      : "recipientCompany" in document
        ? document.recipientCompany
        : "toName" in document
          ? document.toName
          : null;
  const deliveredToAddress =
    "deliveredToAddress" in document
      ? document.deliveredToAddress
      : "toAddress" in document
        ? document.toAddress
        : null;
  const fromName = "fromName" in document ? document.fromName : null;
  const fromAddress = "fromAddress" in document ? document.fromAddress : null;
  const paymentTerms = "paymentTerms" in document ? document.paymentTerms : null;
  const offerKind = "offerKind" in document ? document.offerKind : null;
  const deliveryNotes = "deliveryNotes" in document ? document.deliveryNotes : null;
  const salesPerson = "salesPerson" in document ? document.salesPerson : null;
  const withSignature = "withSignature" in document ? document.withSignature : true;
  const notesOnNextPage =
    type === "SPH" && "notesOnNextPage" in document ? Boolean(document.notesOnNextPage) : false;
  const showPpn =
    type === "SPH" && "showPpn" in document ? Boolean(document.showPpn) : false;
  const sphPpn = showPpn ? total * 0.11 : 0;
  const sphGrandTotal = total + sphPpn;
  const signerName =
    type === "PURCHASE_ORDER" && salesPerson
      ? salesPerson
      : "Realdi Adithya Saputra";
  const poTaxId = "taxId" in document ? document.taxId : null;
  const poSubtotal = type === "PURCHASE_ORDER" ? total : 0;
  const poPpn = poSubtotal * 0.11;
  const poGrandTotal = poSubtotal + poPpn;
  const invoiceSubtotal = type === "INVOICE" || type === "PERFORM_INVOICE"
    ? lines.reduce((sum, line) => {
        const taxable = "taxable" in line ? line.taxable !== false : true;
        if (!taxable) return sum;
        return sum + Number(line.quantity) * Number(line.unitPrice);
      }, 0)
    : 0;
  const invoiceNonTaxable = type === "INVOICE" || type === "PERFORM_INVOICE"
    ? lines.reduce((sum, line) => {
        const taxable = "taxable" in line ? line.taxable !== false : true;
        if (taxable) return sum;
        return sum + Number(line.quantity) * Number(line.unitPrice);
      }, 0)
    : 0;
  const invoicePpn = invoiceSubtotal * 0.11;
  const invoiceGrandTotal = invoiceSubtotal + invoicePpn + invoiceNonTaxable;
  const sphPartnerName = (deliveredToName || "Netciti").trim();
  const previewUrl = await getRequestUrlForPath(getDocumentPreviewPath(type, id));
  const qrDataUrl = await getDocumentQrDataUrl(previewUrl);
  const printFileName = buildDocumentPrintFileName(document.documentNumber, type);

  return (
    <main className="doc-preview-page relative bg-slate-200 p-4">
      <Suspense fallback={null}>
        <PrintButton fileName={printFileName} />
      </Suspense>
      {type === "SPH" && <ExportExcelButton href={`/api/documents/SPH/${id}/excel`} />}
      <div className="print-page-number-footer" aria-hidden="true" />
      <article
        className={`doc-preview container${type === "INVOICE" ? " doc-preview--invoice" : ""}${type === "PERFORM_INVOICE" ? " doc-preview--perform-invoice" : ""}${type === "SPH" ? " doc-preview--sph" : ""}`}
        data-doc-locale={locale}
      >
        <div className="letterhead">
          <div className="letterhead-content">
            <Image
              src="/tda-logo-transparent.png"
              alt="TDA Logo"
              className="letterhead-logo"
              width={96}
              height={36}
              priority
            />
            <div className="letterhead-text">
              <div className="company-name">{company?.companyName ?? "PT. TRANSFORMASI DIGITAL ABADI"}</div>
              <div className="company-address">{company?.address ?? "-"}</div>
              <div className="company-contact">
                {company?.phone ?? "-"} | {company?.email ?? "-"} | {company?.website ?? "-"}
              </div>
            </div>
          </div>
          <div className="letterhead-qr" title={previewUrl}>
            {/* eslint-disable-next-line @next/next/no-img-element -- data URL from server QRCode */}
            <img src={qrDataUrl} alt={t.qrAlt} className="doc-qr-img" width={54} height={54} />
            <span className="doc-qr-label">{t.qrLabel}</span>
          </div>
        </div>

        <div className="invoice-title">{t.documentTitle}</div>

        <div className="document-info">
          <div className="info-row"><span className="info-label">{t.date}</span><span className="info-value">: {formatDateDDMMYYYY(document.issueDate)}</span></div>
          <div className="info-row"><span className="info-label">{documentNumberLabel(type, t)}</span><span className="info-value">: {document.documentNumber ?? t.draft}</span></div>
          {(referencePoNumber || type === "SURAT_JALAN") && (
            <div className="info-row">
              <span className="info-label">{t.poNo}</span>
              <span className="info-value">: {referencePoNumber ?? "-"}</span>
            </div>
          )}
          {referenceBastSjNumber && <div className="info-row"><span className="info-label">{t.bastSjNo}</span><span className="info-value">: {referenceBastSjNumber}</span></div>}
          {type === "INVOICE" && taxInvoiceNumber && (
            <div className="info-row">
              <span className="info-label">{t.taxInvoiceNo}</span>
              <span className="info-value">: {taxInvoiceNumber}</span>
            </div>
          )}
          {(type === "INVOICE" || type === "PERFORM_INVOICE") && billingPhase && (
            <div className="info-row">
              <span className="info-label">{t.billingPhase}</span>
              <span className="info-value">: {getBillingPhaseLabel(billingPhase, locale)}</span>
            </div>
          )}
          {poTaxId && (type === "INVOICE" || type === "PERFORM_INVOICE" || type === "PURCHASE_ORDER") && <div className="info-row"><span className="info-label">{t.taxId}</span><span className="info-value">: {poTaxId}</span></div>}
          {subject && <div className="info-row"><span className="info-label">{t.subject}</span><span className="info-value">: {subject}</span></div>}
        </div>

        {(type === "INVOICE" || type === "PERFORM_INVOICE" || type === "PURCHASE_ORDER" || type === "SURAT_JALAN") && (
          <div className="address-section">
            <div className="address-box">
              <div className="address-title">
                {type === "INVOICE" || type === "PERFORM_INVOICE" ? t.billTo : type === "PURCHASE_ORDER" ? t.orderTo : t.sentFrom}
              </div>
              {renderAddress(type === "SURAT_JALAN" ? fromName : billToName, type === "SURAT_JALAN" ? fromAddress : billToAddress)}
            </div>
            <div className="address-box">
              <div className="address-title">{type === "SURAT_JALAN" ? t.sentTo : t.deliveredTo}</div>
              {renderAddress(deliveredToName, deliveredToAddress)}
            </div>
          </div>
        )}

        {type === "SPH" && (
          <div className="doc-section">
            <div className="payment-title">{t.to}</div>
            <div>{t.attnPrefix} {sphNameForSalutation(billToName)}</div>
            <div>{deliveredToName || "-"}</div>
          </div>
        )}

        {type === "SPH" && (
          <div className="doc-section">
            <p>{t.sphIntroGreeting}</p>
            <p>{t.sphIntroBody(sphPartnerName)}</p>
          </div>
        )}

        <table className="item-table">
          <thead>
            {type === "SURAT_JALAN" ? (
              <tr>
                <th>{t.itemNo}</th>
                <th>{t.itemDescription}</th>
                <th className="text-center">{t.quantity}</th>
                <th className="text-center">{t.unit}</th>
                <th className="text-center">{t.condition}</th>
              </tr>
            ) : (
              <tr>
                <th>{type === "SPH" ? t.itemName : t.itemDescription}</th>
                <th className={`text-center${type === "SPH" ? " col-qty" : ""}`}>
                  {type === "SPH" ? t.qty : t.quantity}
                </th>
                <th className="text-center">{t.unit}</th>
                <th className="text-right">{type === "SPH" ? t.unitPrice : t.price}</th>
                <th className="text-right">{t.total}</th>
              </tr>
            )}
          </thead>
          <tbody>
            {type === "SPH"
              ? (() => {
                  const sphLines = lines.map((line) => ({
                    ...line,
                    groupName: "groupName" in line ? line.groupName : null,
                  }));
                  const { ungrouped, groups } = groupSphItems(sphLines);
                  const colCount = 5;
                  const renderItemRow = (line: (typeof sphLines)[number]) => {
                    const lineTotal = Number(line.quantity) * Number(line.unitPrice);
                    return (
                      <tr key={line.id}>
                        <td>
                          {renderDescription(type, line.description)}
                          {renderDetail(type, line.detail)}
                        </td>
                        <td className="text-center col-qty">{Number(line.quantity)}</td>
                        <td className="text-center">{line.unit}</td>
                        <td className="text-right">
                          {formatCurrencyAmount(Number(line.unitPrice), locale)}
                        </td>
                        <td className="text-right">
                          {formatCurrencyAmount(lineTotal, locale)}
                        </td>
                      </tr>
                    );
                  };
                  return (
                    <>
                      {ungrouped.map(renderItemRow)}
                      {groups.map((group) => (
                        <Fragment key={`group-${group.name}`}>
                          <tr className="sph-group-header">
                            <td colSpan={colCount}>{group.name}</td>
                          </tr>
                          {group.items.map(renderItemRow)}
                          <tr className="sph-group-subtotal">
                            <td colSpan={4} className="text-right">
                              {t.groupSubtotal(group.name)}
                            </td>
                            <td className="text-right">
                              {formatCurrencyAmount(group.subtotal, locale)}
                            </td>
                          </tr>
                        </Fragment>
                      ))}
                    </>
                  );
                })()
              : lines.map((line, index) => {
                  const lineTotal = Number(line.quantity) * Number(line.unitPrice);
                  if (type === "SURAT_JALAN") {
                    return (
                      <tr key={line.id}>
                        <td className="text-center">{index + 1}</td>
                        <td>
                          {renderDescription(type, line.description)}
                          {line.detail && <div className="line-detail">{line.detail}</div>}
                        </td>
                        <td className="text-center">{Number(line.quantity)}</td>
                        <td className="text-center">{line.unit}</td>
                        <td className="text-center">{line.detail ? t.conditionGood : "-"}</td>
                      </tr>
                    );
                  }

                  return (
                    <tr key={line.id}>
                      <td>
                        {renderDescription(type, line.description)}
                        {renderDetail(type, line.detail)}
                      </td>
                      <td className="text-center">{Number(line.quantity)}</td>
                      <td className="text-center">{line.unit}</td>
                      <td className="text-right">
                        {formatCurrency(Number(line.unitPrice), locale)}
                      </td>
                      <td className="text-right">{formatCurrency(lineTotal, locale)}</td>
                    </tr>
                  );
                })}
          </tbody>
        </table>

        {type === "PURCHASE_ORDER" ? (
          <table className="item-table doc-totals-table">
            <tbody>
              <tr>
                <td style={{ fontWeight: "bold" }}>{t.subtotal}</td>
                <td style={{ textAlign: "right", fontWeight: "bold" }}>
                  {formatCurrency(poSubtotal, locale)}
                </td>
              </tr>
              <tr>
                <td style={{ fontWeight: "bold" }}>{t.ppn}</td>
                <td style={{ textAlign: "right", fontWeight: "bold" }}>
                  {formatCurrency(poPpn, locale)}
                </td>
              </tr>
              <tr style={{ borderTop: "2px solid #2c3e50" }}>
                <td style={{ fontWeight: "bold" }}>{t.totalPurchaseOrder}</td>
                <td style={{ textAlign: "right", fontWeight: "bold" }}>
                  {formatCurrency(poGrandTotal, locale)}
                </td>
              </tr>
            </tbody>
          </table>
        ) : type === "INVOICE" || type === "PERFORM_INVOICE" ? (
          <table className="item-table doc-totals-table">
            <tbody>
              <tr>
                <td style={{ fontWeight: "bold" }}>{t.subtotal}</td>
                <td style={{ textAlign: "right", fontWeight: "bold" }}>
                  {formatCurrency(invoiceSubtotal, locale)}
                </td>
              </tr>
              <tr>
                <td style={{ fontWeight: "bold" }}>{t.ppn}</td>
                <td style={{ textAlign: "right", fontWeight: "bold" }}>
                  {formatCurrency(invoicePpn, locale)}
                </td>
              </tr>
              {invoiceNonTaxable > 0 && (
                <tr>
                  <td style={{ fontWeight: "bold" }}>{t.nonTaxable}</td>
                  <td style={{ textAlign: "right", fontWeight: "bold" }}>
                    {formatCurrency(invoiceNonTaxable, locale)}
                  </td>
                </tr>
              )}
              <tr style={{ borderTop: "2px solid #2c3e50" }}>
                <td style={{ fontWeight: "bold" }}>{t.totalOrder}</td>
                <td style={{ textAlign: "right", fontWeight: "bold" }}>
                  {formatCurrency(invoiceGrandTotal, locale)}
                </td>
              </tr>
            </tbody>
          </table>
        ) : type === "SPH" ? (
          showPpn ? (
            <table className="item-table doc-totals-table doc-totals-table--sph">
              <tbody>
                <tr>
                  <td>{t.subtotal}</td>
                  <td className="text-right">{formatCurrencyAmount(total, locale)}</td>
                </tr>
                <tr>
                  <td>{t.ppn}</td>
                  <td className="text-right">{formatCurrencyAmount(sphPpn, locale)}</td>
                </tr>
                <tr>
                  <td>Total</td>
                  <td className="text-right">{formatCurrencyAmount(sphGrandTotal, locale)}</td>
                </tr>
              </tbody>
            </table>
          ) : (
            <div className="total-section">
              <div className="total-row">
                {t.grandTotal} (IDR): {formatCurrencyAmount(total, locale)}
              </div>
            </div>
          )
        ) : type !== "SURAT_JALAN" && (
          <div className="total-section">
            <div className="total-row">{t.grandTotal}: {formatCurrency(total, locale)}</div>
          </div>
        )}

        {type === "SPH" ? (
          <div className={`doc-side-by-side${notesOnNextPage ? " doc-break-before-page" : ""}`}>
            <div className="payment-info">
              <div className="payment-title">{t.paymentTerms}</div>
              {paymentTerms ? renderBulletLines(paymentTerms) : <div>-</div>}
            </div>
            <div className="payment-info">
              <div className="payment-title">{t.offerNotes}</div>
              {offerNotes.length > 0
                ? renderBulletLines(offerNotes.join("\n"))
                : <div>-</div>}
            </div>
          </div>
        ) : (
          paymentTerms &&
          type !== "SURAT_JALAN" && (
            <div className="payment-info">
              <div className="payment-title">{type === "INVOICE" || type === "PERFORM_INVOICE" ? t.paymentTransfer : t.paymentTerms}</div>
              {renderBulletLines(paymentTerms)}
            </div>
          )
        )}

        {deliveryNotes && type === "SURAT_JALAN" && (
          <div className="payment-info">
            <div className="payment-title">{t.deliveryInstructions}</div>
            <div style={{ whiteSpace: "pre-line" }}>{deliveryNotes}</div>
          </div>
        )}

        {additionalNotes.length > 0 && type === "SPH" && (
          <div className="doc-section">
            <div className="payment-title">{t.additionalInformation}</div>
            {additionalNotes.map((note) => (
              <div key={String(note)}>- {String(note)}</div>
            ))}
          </div>
        )}

        {type === "SPH" && (
          <div className="doc-section">
            <p>{getSphClosingText(locale, offerKind)}</p>
          </div>
        )}

        <div className="signature-section">
          <div className="signature-content">
            {type === "SURAT_JALAN" ? (
              withSignature ? (
              <div style={{ width: "100%" }}>
                <div className="signature-dual">
                  <div className="signature-dual-col">
                    <div style={{ fontWeight: 600 }}>{t.sender}</div>
                    <Image
                      src="/tanda-tangan.png"
                      alt={t.signatureAlt}
                      className="signature-image"
                      width={100}
                      height={42}
                    />
                    <div className="signature-line" />
                    <div>
                      <span style={{ display: "inline-block", width: 72 }}>{t.name}</span>: Realdi Adithya Saputra
                    </div>
                    <div>
                      <span style={{ display: "inline-block", width: 72 }}>{t.position}</span>: Sales &amp; Marketing
                    </div>
                    <div>
                      <span style={{ display: "inline-block", width: 72 }}>{t.date}</span>: {formatLongDate(document.issueDate, locale)}
                    </div>
                  </div>
                  <div className="signature-dual-col">
                    <div style={{ fontWeight: 600 }}>{t.receiver}</div>
                    <div className="signature-box" />
                    <div>
                      <span style={{ display: "inline-block", width: 72 }}>{t.name}</span>:
                    </div>
                    <div>
                      <span style={{ display: "inline-block", width: 72 }}>{t.position}</span>:
                    </div>
                    <div>
                      <span style={{ display: "inline-block", width: 72 }}>{t.date}</span>:
                    </div>
                  </div>
                </div>
                <div className="doc-section">
                  <div style={{ fontWeight: 600 }}>{t.notesTitle}</div>
                  <div style={{ fontStyle: "italic" }}>• {t.noteDeliveryInclude}</div>
                  <div style={{ fontStyle: "italic" }}>• {t.noteInspectBeforeSign}</div>
                  <div style={{ fontStyle: "italic" }}>• {t.noteContactCompany}</div>
                </div>
              </div>
              ) : (
                <div style={{ width: "100%" }}>
                  <div className="signature-dual">
                    {[
                      {
                        label: t.sender,
                        company: company?.companyName ?? "PT. TRANSFORMASI DIGITAL ABADI",
                        name: "Realdi Adithya Saputra",
                        position: "Sales & Marketing",
                      },
                      { label: t.receiver, company: deliveredToName, name: "", position: "" },
                    ].map(({ label, company, name, position }) => (
                      <div className="signature-dual-col" key={label}>
                        <div style={{ fontWeight: 600 }}>{label}</div>
                        {company && <div>{company}</div>}
                        <div className="signature-box signature-box-lg" />
                        <div>
                          <span style={{ display: "inline-block", width: 72 }}>{t.name}</span>: {name}
                        </div>
                        <div>
                          <span style={{ display: "inline-block", width: 72 }}>{t.position}</span>: {position}
                        </div>
                        <div>
                          <span style={{ display: "inline-block", width: 72 }}>{t.date}</span>: {formatLongDate(document.issueDate, locale)}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )
            ) : (
              <div className="signature-left">
                <div>{t.yoursSincerely}</div>
                <div className="signature-name" style={{ fontWeight: 600 }}>
                  {company?.companyName ?? "PT. TRANSFORMASI DIGITAL ABADI"}
                </div>
                {withSignature ? (
                  <>
                    <Image
                      src="/tanda-tangan.png"
                      alt={t.signatureAlt}
                      className="signature-image"
                      width={100}
                      height={42}
                    />
                    <div className="signature-line" />
                    <div className="signature-name">{signerName}</div>
                    <div>{t.headOfSales}</div>
                  </>
                ) : (
                  <>
                    <div className="signature-box" style={{ width: 220 }} />
                    <div className="signature-name">{signerName}</div>
                    <div>{t.headOfSales}</div>
                  </>
                )}
              </div>
            )}
          </div>
        </div>
      </article>
    </main>
  );
}

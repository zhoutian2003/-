import { Download, FileSpreadsheet, Upload } from "lucide-react";
import { useRef, useState } from "react";
import type {
  PurchaseSheetCommitResult,
  PurchaseSheetPreview,
  PurchaseWorkbookPreview,
} from "../shared/contracts";
import { formatTwoDecimals } from "./numberFormat";

export function PurchaseImportView({
  busy,
  onDownloadTemplate,
  onPreview,
  onCommit,
}: {
  busy: boolean;
  onDownloadTemplate: () => Promise<unknown>;
  onPreview: (file: File) => Promise<PurchaseWorkbookPreview | null>;
  onCommit: (
    file: File,
    sheetName: string,
    fingerprint: string,
  ) => Promise<PurchaseSheetCommitResult | null>;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<PurchaseWorkbookPreview | null>(null);
  const [committed, setCommitted] = useState<
    Record<string, PurchaseSheetCommitResult>
  >({});

  const selectFile = (selected: File | null) => {
    setFile(selected);
    setPreview(null);
    setCommitted({});
  };

  const parseWorkbook = async () => {
    if (!file) return;
    const result = await onPreview(file);
    if (result) {
      setPreview(result);
      setCommitted({});
    }
  };

  const commitSheet = async (sheet: PurchaseSheetPreview) => {
    if (!file || !sheet.fingerprint) return;
    if (
      !window.confirm(
        `确认导入工作表“${sheet.sheetName}”？\n共 ${sheet.summary.rowCount} 行，数量 ${formatTwoDecimals(sheet.summary.totalQuantity)}，金额 ${formatImportAmount(sheet.summary.totalAmount)}。`,
      )
    )
      return;
    const result = await onCommit(file, sheet.sheetName, sheet.fingerprint);
    if (result) {
      setCommitted((current) => ({
        ...current,
        [sheet.sheetName]: result,
      }));
    }
  };

  return (
    <div className="purchaseImportStack">
      <div className="purchaseImportToolbar">
        <button
          type="button"
          className="secondaryButton"
          onClick={() => void onDownloadTemplate()}
          disabled={busy}
        >
          <Download size={16} />
          下载标准模板
        </button>
        <span>
          支持 .xls 和 .xlsx；逐个检查所有工作表，每个 Sheet 独立导入。
        </span>
      </div>

      <div className="purchaseImportPicker">
        <button
          type="button"
          className="fileUpload purchaseImportFile"
          onClick={() => inputRef.current?.click()}
          disabled={busy}
        >
          <FileSpreadsheet size={28} />
          <strong>{file?.name ?? "选择 Excel 文件"}</strong>
          <span>
            {file
              ? formatFileSize(file.size)
              : "最大 10 MB，支持 .xls 和 .xlsx"}
          </span>
        </button>
        <input
          ref={inputRef}
          type="file"
          accept=".xls,.xlsx,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          hidden
          onChange={(event) => selectFile(event.target.files?.[0] ?? null)}
        />
        <button
          type="button"
          onClick={() => void parseWorkbook()}
          disabled={!file || busy}
        >
          <Upload size={16} />
          解析全部工作表
        </button>
      </div>

      {preview && (
        <div className="purchaseWorkbookPreview">
          <div className="purchaseWorkbookHeading">
            <div>
              <strong>{preview.originalFilename}</strong>
              <span>已检查 {preview.sheetCount} 个工作表</span>
            </div>
          </div>
          {preview.sheets.map((sheet) => (
            <PurchaseSheetCard
              key={sheet.sheetName}
              sheet={sheet}
              busy={busy}
              committed={committed[sheet.sheetName]}
              onCommit={() => void commitSheet(sheet)}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function PurchaseSheetCard({
  sheet,
  busy,
  committed,
  onCommit,
}: {
  sheet: PurchaseSheetPreview;
  busy: boolean;
  committed?: PurchaseSheetCommitResult;
  onCommit: () => void;
}) {
  const errors = sheet.issues.filter((issue) => issue.severity === "error");
  const warnings = sheet.issues.filter((issue) => issue.severity === "warning");
  const status = committed ? "imported" : sheet.status;

  return (
    <section className={`purchaseSheetCard status-${status}`}>
      <header className="purchaseSheetHeader">
        <div>
          <h3>{sheet.sheetName}</h3>
          <span>{sheet.hidden ? "隐藏工作表" : "可见工作表"}</span>
        </div>
        <span className="purchaseSheetStatus">{sheetStatusLabel(status)}</span>
      </header>

      {sheet.status === "empty" ? (
        <p className="purchaseSheetEmpty">该工作表为空，已检查并跳过。</p>
      ) : (
        <>
          <div className="purchaseSheetSummary">
            <SummaryValue label="有效行" value={sheet.summary.rowCount} />
            <SummaryValue
              label="商品种类"
              value={sheet.summary.distinctItemCount}
            />
            <SummaryValue
              label="品种类别"
              value={sheet.summary.categoryCount}
            />
            <SummaryValue
              label="总数量"
              value={formatTwoDecimals(sheet.summary.totalQuantity)}
            />
            <SummaryValue
              label="总金额"
              value={formatImportAmount(sheet.summary.totalAmount)}
            />
            <SummaryValue
              label="日期范围"
              value={
                sheet.summary.dateFrom
                  ? `${sheet.summary.dateFrom} 至 ${sheet.summary.dateTo}`
                  : "-"
              }
            />
            <SummaryValue label="新商品" value={sheet.summary.newItemCount} />
            <SummaryValue
              label="新供货商"
              value={sheet.summary.newSupplierCount}
            />
          </div>

          {sheet.issues.length > 0 && (
            <div className="purchaseSheetIssues">
              {errors.length > 0 && <strong>{errors.length} 个错误</strong>}
              {warnings.length > 0 && <strong>{warnings.length} 个提醒</strong>}
              <ul>
                {sheet.issues.slice(0, 100).map((issue, index) => (
                  <li
                    key={`${issue.rowNumber}-${issue.column}-${index}`}
                    className={`issue-${issue.severity}`}
                  >
                    {issue.rowNumber ? `第 ${issue.rowNumber} 行` : "工作表"}
                    {issue.column ? ` · ${issue.column}` : ""}：{issue.message}
                  </li>
                ))}
              </ul>
              {sheet.issues.length > 100 && (
                <span>另有 {sheet.issues.length - 100} 条问题未展开。</span>
              )}
            </div>
          )}

          {sheet.rows.length > 0 && (
            <div className="tableWrap purchaseImportTableWrap">
              <table className="purchaseImportTable">
                <thead>
                  <tr>
                    <th>行号</th>
                    <th>日期</th>
                    <th>品种类别</th>
                    <th>名称</th>
                    <th>规格型号</th>
                    <th>单位</th>
                    <th>数量</th>
                    <th>单价</th>
                    <th>金额</th>
                    <th>备注</th>
                    <th>供货商</th>
                    <th>回收</th>
                  </tr>
                </thead>
                <tbody>
                  {sheet.rows.slice(0, 20).map((row) => (
                    <tr key={row.rowNumber}>
                      <td className="number">{row.rowNumber}</td>
                      <td>{row.purchasedAt}</td>
                      <td>{row.category}</td>
                      <td>{row.itemName}</td>
                      <td>{row.sku}</td>
                      <td>{row.unit}</td>
                      <td className="number">
                        {formatTwoDecimals(row.quantity)}
                      </td>
                      <td className="number">
                        {formatImportAmount(row.unitPrice)}
                      </td>
                      <td className="number">
                        {formatImportAmount(row.totalAmount)}
                      </td>
                      <td>{row.notes || "-"}</td>
                      <td>{row.supplierName}</td>
                      <td>{row.requiresRecycling ? "需要" : "无需"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {sheet.rows.length > 20 && (
                <p className="purchasePreviewLimit">
                  仅展示前 20 行，其余 {sheet.rows.length - 20} 行已完成校验。
                </p>
              )}
            </div>
          )}

          <div className="actions purchaseSheetActions">
            {committed ? (
              <span className="purchaseCommitResult">
                批次 #{committed.batchId} · 库存流水 {committed.importedRows} 条
                · {committed.importedAt}
              </span>
            ) : (
              <button
                type="button"
                onClick={onCommit}
                disabled={busy || sheet.status !== "ready"}
              >
                确认导入此 Sheet
              </button>
            )}
          </div>
        </>
      )}
    </section>
  );
}

function SummaryValue({
  label,
  value,
}: {
  label: string;
  value: string | number;
}) {
  return (
    <div>
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

function sheetStatusLabel(status: PurchaseSheetPreview["status"] | "imported") {
  if (status === "empty") return "空表 · 已跳过";
  if (status === "invalid") return "校验失败";
  if (status === "duplicate") return "重复批次";
  if (status === "imported") return "已导入";
  return "可以导入";
}

function formatImportAmount(value: number) {
  return new Intl.NumberFormat("zh-CN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value);
}

function formatFileSize(size: number) {
  if (size < 1024 * 1024) return `${Math.max(1, Math.round(size / 1024))} KB`;
  return `${(size / 1024 / 1024).toFixed(1)} MB`;
}

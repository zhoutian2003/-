import { useEffect, useMemo, useState, type FormEvent } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ChevronDown,
  ChevronRight,
  Download,
  History,
  Plus,
  Trash2,
  X,
} from "lucide-react";
import { api } from "./api";
import { confirmRegistration } from "./confirmRegistration";
import {
  AutocompleteInput,
  type AutocompleteOption,
} from "./components/AutocompleteInput";
import {
  formatRawMaterialWeight,
  maxRawMaterialWeightScale,
  parseRawMaterialWeight,
} from "../shared/contracts";
import type {
  RawMaterialReceipt,
  RawMaterialReceiptAudit,
  RawMaterialReceiptFilters,
  RawMaterialReceiptGroup,
  RawMaterialReceiptInput,
} from "../shared/contracts";

const pageSize = 10;
let draftKeySequence = 0;

export function RawMaterialsView({
  active,
  canEdit,
  canViewHistory,
  busy,
  onCreate,
  onUpdate,
}: {
  active: boolean;
  canEdit: boolean;
  canViewHistory: boolean;
  busy: boolean;
  onCreate: (payload: RawMaterialReceiptInput) => Promise<boolean>;
  onUpdate: (id: number, payload: RawMaterialReceiptInput) => Promise<boolean>;
}) {
  const initialRange = useMemo(() => currentMonthRange(), []);
  const [filters, setFilters] =
    useState<Required<RawMaterialReceiptFilters>>(initialRange);
  const [form, setForm] = useState(createReceiptFormState);
  const [selected, setSelected] = useState<RawMaterialReceipt | null>(null);
  const [editForm, setEditForm] = useState(createReceiptFormState);
  const [expandedIds, setExpandedIds] = useState<Set<number>>(new Set());
  const [page, setPage] = useState(1);
  const [pageInput, setPageInput] = useState("1");
  const [localError, setLocalError] = useState("");
  const [exportBusy, setExportBusy] = useState(false);
  const queryClient = useQueryClient();

  const receiptsQuery = useQuery({
    queryKey: ["rawMaterialReceipts", filters.startDate, filters.endDate],
    queryFn: () => api.rawMaterialReceipts(filters),
    enabled: active,
  });
  const autocompleteQuery = useQuery({
    queryKey: ["rawMaterialReceipts", "autocomplete"],
    queryFn: () => api.rawMaterialReceipts(),
    enabled: active && canEdit,
  });
  const historyQuery = useQuery({
    queryKey: ["rawMaterialReceiptHistory", selected?.id],
    queryFn: () => api.rawMaterialReceiptHistory(selected!.id),
    enabled: active && canViewHistory && selected !== null,
  });
  const receipts = receiptsQuery.data ?? [];
  const autocompleteOptions = useMemo(
    () =>
      rawMaterialAutocompleteOptions(
        autocompleteQuery.data ?? receiptsQuery.data ?? [],
      ),
    [autocompleteQuery.data, receiptsQuery.data],
  );
  const pageCount = Math.max(1, Math.ceil(receipts.length / pageSize));
  const normalizedPage = Math.min(page, pageCount);
  const pageRows = receipts.slice(
    (normalizedPage - 1) * pageSize,
    normalizedPage * pageSize,
  );
  const totalWeighbridgeWeight = receipts.reduce(
    (sum, receipt) => sum + receipt.weighbridgeWeight,
    0,
  );
  const totalWeighbridgeWeightScale = maxRawMaterialWeightScale(
    receipts.map((receipt) => receipt.weighbridgeWeightScale),
  );

  useEffect(() => {
    setPage(1);
  }, [filters.startDate, filters.endDate]);

  useEffect(() => {
    if (page !== normalizedPage) setPage(normalizedPage);
    setPageInput(String(normalizedPage));
  }, [page, normalizedPage]);

  const submitCreate = async (event: FormEvent) => {
    event.preventDefault();
    setLocalError("");
    const weightError = receiptWeightError(form);
    if (weightError) {
      setLocalError(weightError);
      return;
    }
    const payload = receiptPayload(form);
    const preview = receiptPreview(form);
    const lineCount = payload.groups.reduce(
      (sum, group) => sum + group.lines.length,
      0,
    );
    if (
      !confirmRegistration(
        `确认登记原材料入库：车牌号 ${payload.vehicleNumber}，${payload.groups.length} 个计重组、${lineCount} 条规格；开单重量合计 ${formatWeight(preview.documentWeight, preview.documentWeightScale)} 吨，过磅重量合计 ${formatWeight(preview.weighbridgeWeight, preview.weighbridgeWeightScale)} 吨，金额合计 ${formatMoney(preview.knownAmount)} 元？`,
      )
    )
      return;
    const ok = await onCreate(payload);
    if (!ok) return;
    setForm(createReceiptFormState());
    await invalidateRawMaterialQueries(queryClient);
  };

  const submitUpdate = async (event: FormEvent) => {
    event.preventDefault();
    if (!selected || !canEdit) return;
    setLocalError("");
    const weightError = receiptWeightError(editForm);
    if (weightError) {
      setLocalError(weightError);
      return;
    }
    const ok = await onUpdate(selected.id, receiptPayload(editForm));
    if (!ok) return;
    const selectedId = selected.id;
    setSelected(null);
    await invalidateRawMaterialQueries(queryClient, selectedId);
  };

  const openReceipt = (receipt: RawMaterialReceipt) => {
    setSelected(receipt);
    setEditForm(receiptFormState(receipt));
    setLocalError("");
  };

  const toggleExpanded = (id: number) => {
    setExpandedIds((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const exportRows = async () => {
    setExportBusy(true);
    setLocalError("");
    try {
      await api.downloadExport(api.rawMaterialReceiptExportUrl(filters));
    } catch (error) {
      setLocalError(error instanceof Error ? error.message : "导出失败");
    } finally {
      setExportBusy(false);
    }
  };

  const commitPage = () => {
    const target = Number(pageInput);
    if (!Number.isInteger(target)) {
      setPageInput(String(normalizedPage));
      return;
    }
    setPage(Math.min(pageCount, Math.max(1, target)));
  };

  return (
    <section className="panel rawMaterialsPanel">
      {canEdit && (
        <form className="stack rawMaterialEntry" onSubmit={submitCreate}>
          <div className="panelTitle">
            <div>
              <h2>原材料入库登记</h2>
              <p>
                一次入库可由库房人员按实际情况自行划分多个计重组；每组独立记录重量和价格，组内可添加多条规格。
              </p>
            </div>
          </div>
          <ReceiptEditor
            form={form}
            onChange={setForm}
            options={autocompleteOptions}
          />
          <div className="actions">
            <button type="submit" disabled={busy}>
              登记原材料
            </button>
          </div>
        </form>
      )}

      <div className="rawMaterialListHeader">
        <div>
          <h2>原材料清单</h2>
          <p>
            当前筛选分组过磅重量合计：
            <strong>
              {formatWeight(
                totalWeighbridgeWeight,
                totalWeighbridgeWeightScale,
              )}{" "}
              吨
            </strong>
            <span>（各计重组相加，不重复计算规格明细）</span>
          </p>
        </div>
        <div className="rawMaterialToolbar">
          <label>
            <span>开始日期</span>
            <input
              type="date"
              value={filters.startDate}
              onChange={(event) =>
                setFilters((current) => ({
                  ...current,
                  startDate: event.target.value,
                }))
              }
            />
          </label>
          <label>
            <span>结束日期</span>
            <input
              type="date"
              value={filters.endDate}
              onChange={(event) =>
                setFilters((current) => ({
                  ...current,
                  endDate: event.target.value,
                }))
              }
            />
          </label>
          <button
            type="button"
            className="secondaryButton"
            onClick={() => setFilters(currentMonthRange())}
          >
            本月
          </button>
          <button
            type="button"
            className="secondaryButton"
            onClick={() => void exportRows()}
            disabled={exportBusy}
          >
            <Download size={15} />
            {exportBusy ? "导出中" : "导出 Excel"}
          </button>
        </div>
      </div>

      {(localError || receiptsQuery.error) && (
        <p className="formError" role="alert">
          {localError ||
            (receiptsQuery.error instanceof Error
              ? receiptsQuery.error.message
              : "原材料清单加载失败")}
        </p>
      )}

      <div className="tableWrap">
        <table className="rawMaterialTable">
          <thead>
            <tr>
              <th>日期</th>
              <th>车牌号</th>
              <th>计重组</th>
              <th>规格明细</th>
              <th>供应商</th>
              <th>开单重量合计</th>
              <th>金额</th>
              <th>过磅重量合计</th>
              <th>下差合计</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            {pageRows.map((receipt) => {
              const expanded = expandedIds.has(receipt.id);
              const lineCount = receipt.groups.reduce(
                (sum, group) => sum + group.lines.length,
                0,
              );
              return (
                <ReceiptRows
                  key={receipt.id}
                  receipt={receipt}
                  expanded={expanded}
                  lineCount={lineCount}
                  onToggle={() => toggleExpanded(receipt.id)}
                  onOpen={() => openReceipt(receipt)}
                  canEdit={canEdit}
                />
              );
            })}
            {!receiptsQuery.isLoading && !pageRows.length && (
              <tr>
                <td colSpan={10} className="emptyCell">
                  当前日期范围内暂无原材料记录
                </td>
              </tr>
            )}
            {receiptsQuery.isLoading && (
              <tr>
                <td colSpan={10} className="emptyCell">
                  正在加载原材料清单……
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <div className="paginationBar">
        <span>
          共 {receipts.length} 条，每页 {pageSize} 行，当前第 {normalizedPage}{" "}
          页
        </span>
        <div className="paginationButtons">
          <button
            type="button"
            className="secondaryButton"
            onClick={() => setPage((current) => Math.max(1, current - 1))}
            disabled={normalizedPage <= 1}
          >
            上一页
          </button>
          <label>
            第
            <input
              className="paginationPageInput"
              type="number"
              min="1"
              max={pageCount}
              value={pageInput}
              onChange={(event) => setPageInput(event.target.value)}
              onBlur={commitPage}
              onKeyDown={(event) => {
                if (event.key !== "Enter") return;
                event.preventDefault();
                commitPage();
              }}
              aria-label="原材料清单页码"
            />
            / {pageCount} 页
          </label>
          <button
            type="button"
            className="secondaryButton"
            onClick={() =>
              setPage((current) => Math.min(pageCount, current + 1))
            }
            disabled={normalizedPage >= pageCount}
          >
            下一页
          </button>
        </div>
      </div>

      {selected && (
        <div
          className="rawMaterialDialogBackdrop"
          onMouseDown={() => setSelected(null)}
        >
          <section
            className="rawMaterialDialog rawMaterialNestedDialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="raw-material-dialog-title"
            onMouseDown={(event) => event.stopPropagation()}
          >
            <div className="rawMaterialDialogTitle">
              <div>
                <h2 id="raw-material-dialog-title">
                  {canEdit ? "编辑原材料入库" : "原材料入库详情"}
                </h2>
                {canViewHistory && (
                  <p>
                    记录 #{selected.id} · 最近修改人{" "}
                    {selected.updatedByName || "-"}
                  </p>
                )}
              </div>
              <button
                type="button"
                className="iconButton"
                onClick={() => setSelected(null)}
                aria-label="关闭原材料详情"
              >
                <X size={18} />
              </button>
            </div>
            <form className="stack" onSubmit={submitUpdate}>
              <ReceiptEditor
                form={editForm}
                onChange={setEditForm}
                options={autocompleteOptions}
                readOnly={!canEdit}
              />
              {canEdit && (
                <div className="actions">
                  <button type="submit" disabled={busy}>
                    保存修改
                  </button>
                </div>
              )}
            </form>
            {canViewHistory && (
              <div className="rawMaterialHistory">
                <h3>
                  <History size={17} /> 修改历史
                </h3>
                {historyQuery.isLoading && <p>正在加载修改历史……</p>}
                {historyQuery.error && (
                  <p className="formError">修改历史加载失败</p>
                )}
                {(historyQuery.data ?? []).map((audit) => (
                  <article key={audit.id}>
                    <strong>
                      {audit.action === "create" ? "创建记录" : "修改记录"}
                    </strong>
                    <span>
                      {audit.changedByName || "-"} · {audit.changedAt}
                    </span>
                    <p>{auditSummary(audit)}</p>
                  </article>
                ))}
              </div>
            )}
          </section>
        </div>
      )}
    </section>
  );
}

function ReceiptRows({
  receipt,
  expanded,
  lineCount,
  onToggle,
  onOpen,
  canEdit,
}: {
  receipt: RawMaterialReceipt;
  expanded: boolean;
  lineCount: number;
  onToggle: () => void;
  onOpen: () => void;
  canEdit: boolean;
}) {
  const suppliers = Array.from(
    new Set(receipt.groups.map((group) => group.supplierName)),
  );
  return (
    <>
      <tr className="rawMaterialRow">
        <td>{receipt.receiptDate}</td>
        <td>{receipt.vehicleNumber || "未填写"}</td>
        <td>{receipt.groups.length} 组</td>
        <td>{lineCount} 条</td>
        <td>{suppliers.join("、")}</td>
        <td className="number">
          {formatWeight(receipt.documentWeight, receipt.documentWeightScale)}
        </td>
        <td className="number">
          {receipt.unpricedGroupCount > 0
            ? `已知 ${formatMoney(receipt.knownAmount)}；${receipt.unpricedGroupCount} 组未填`
            : formatMoney(receipt.amount ?? 0)}
        </td>
        <td className="number">
          {formatWeight(
            receipt.weighbridgeWeight,
            receipt.weighbridgeWeightScale,
          )}
        </td>
        <td
          className={
            receipt.weightDifference < 0 ? "negative number" : "number"
          }
        >
          {formatWeight(
            receipt.weightDifference,
            receipt.weightDifferenceScale,
          )}
        </td>
        <td>
          <div className="rawMaterialRowActions">
            <button
              type="button"
              className="secondaryButton"
              onClick={onToggle}
            >
              {expanded ? (
                <ChevronDown size={15} />
              ) : (
                <ChevronRight size={15} />
              )}
              {expanded ? "收起" : "展开"}
            </button>
            <button type="button" className="secondaryButton" onClick={onOpen}>
              {canEdit ? "编辑" : "查看"}
            </button>
          </div>
        </td>
      </tr>
      {expanded && (
        <tr className="rawMaterialExpandedRow">
          <td colSpan={10}>
            <ReceiptGroupSummary groups={receipt.groups} />
          </td>
        </tr>
      )}
    </>
  );
}

function ReceiptGroupSummary({
  groups,
}: {
  groups: RawMaterialReceiptGroup[];
}) {
  return (
    <div className="rawMaterialGroupSummary">
      {groups.map((group, groupIndex) => (
        <section key={group.id} className="rawMaterialGroupCard">
          <h3>
            计重组 {groupIndex + 1}：{group.name}
          </h3>
          <p>
            {group.supplierName} · 开单{" "}
            {formatWeight(group.documentWeight, group.documentWeightScale)} 吨 ·
            过磅{" "}
            {formatWeight(
              group.weighbridgeWeight,
              group.weighbridgeWeightScale,
            )}{" "}
            吨 · 下差{" "}
            {formatWeight(group.weightDifference, group.weightDifferenceScale)}{" "}
            吨 ·{" "}
            {group.unitPrice === null
              ? "单价未填写"
              : `单价 ${formatMoney(group.unitPrice)} 元/吨，金额 ${formatMoney(group.amount ?? 0)} 元`}
          </p>
          <table>
            <thead>
              <tr>
                <th>型号规格</th>
                <th>单位</th>
                <th>数量</th>
              </tr>
            </thead>
            <tbody>
              {group.lines.map((line) => (
                <tr key={line.id}>
                  <td>{line.specification}</td>
                  <td>{line.unit}</td>
                  <td className="number">{line.quantity}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ))}
    </div>
  );
}

interface ReceiptFormState {
  receiptDate: string;
  vehicleNumber: string;
  groups: ReceiptGroupFormState[];
}

interface ReceiptGroupFormState {
  key: string;
  id?: number;
  name: string;
  supplierName: string;
  documentWeight: string;
  unitPrice: string;
  weighbridgeWeight: string;
  lines: ReceiptLineFormState[];
}

interface ReceiptLineFormState {
  key: string;
  id?: number;
  specification: string;
  unit: string;
  quantity: string;
}

function ReceiptEditor({
  form,
  onChange,
  options,
  readOnly = false,
}: {
  form: ReceiptFormState;
  onChange: (form: ReceiptFormState) => void;
  options: ReceiptAutocompleteOptions;
  readOnly?: boolean;
}) {
  const preview = receiptPreview(form);
  const updateGroup = (index: number, group: ReceiptGroupFormState) =>
    onChange({
      ...form,
      groups: form.groups.map((current, currentIndex) =>
        currentIndex === index ? group : current,
      ),
    });
  return (
    <div className="rawMaterialNestedEditor">
      <div className="formGrid rawMaterialHeaderForm">
        <label>
          <span>日期</span>
          <input
            type="date"
            value={form.receiptDate}
            onChange={(event) =>
              onChange({ ...form, receiptDate: event.target.value })
            }
            readOnly={readOnly}
            required
          />
        </label>
        <label>
          <span>车牌号</span>
          <input
            value={form.vehicleNumber}
            maxLength={64}
            onChange={(event) =>
              onChange({ ...form, vehicleNumber: event.target.value })
            }
            readOnly={readOnly}
            required
          />
        </label>
        <label>
          <span>开单重量合计（吨）</span>
          <input
            value={formatWeight(
              preview.documentWeight,
              preview.documentWeightScale,
            )}
            readOnly
          />
        </label>
        <label>
          <span>过磅重量合计（吨）</span>
          <input
            value={formatWeight(
              preview.weighbridgeWeight,
              preview.weighbridgeWeightScale,
            )}
            readOnly
          />
        </label>
        <label>
          <span>下差合计（吨）</span>
          <input
            value={formatWeight(
              preview.weightDifference,
              preview.weightDifferenceScale,
            )}
            readOnly
          />
        </label>
        <label>
          <span>金额合计</span>
          <input
            value={
              preview.unpricedGroupCount
                ? "请填写全部单价"
                : formatMoney(preview.knownAmount)
            }
            readOnly
          />
        </label>
      </div>

      <div className="rawMaterialGroupsEditor">
        {form.groups.map((group, groupIndex) => (
          <ReceiptGroupFields
            key={group.key}
            group={group}
            groupIndex={groupIndex}
            onChange={(next) => updateGroup(groupIndex, next)}
            onRemove={() =>
              onChange({
                ...form,
                groups: form.groups.filter((_, index) => index !== groupIndex),
              })
            }
            canRemove={form.groups.length > 1}
            options={options}
            readOnly={readOnly}
          />
        ))}
      </div>
      {!readOnly && (
        <button
          type="button"
          className="secondaryButton rawMaterialAddGroup"
          onClick={() =>
            onChange({
              ...form,
              groups: [...form.groups, createGroupFormState()],
            })
          }
        >
          <Plus size={16} /> 新增计重组
        </button>
      )}
    </div>
  );
}

function ReceiptGroupFields({
  group,
  groupIndex,
  onChange,
  onRemove,
  canRemove,
  options,
  readOnly,
}: {
  group: ReceiptGroupFormState;
  groupIndex: number;
  onChange: (group: ReceiptGroupFormState) => void;
  onRemove: () => void;
  canRemove: boolean;
  options: ReceiptAutocompleteOptions;
  readOnly: boolean;
}) {
  const preview = groupPreview(group);
  const field = (
    key:
      | "name"
      | "supplierName"
      | "documentWeight"
      | "unitPrice"
      | "weighbridgeWeight",
    value: string,
  ) => onChange({ ...group, [key]: value });
  const updateLine = (index: number, line: ReceiptLineFormState) =>
    onChange({
      ...group,
      lines: group.lines.map((current, currentIndex) =>
        currentIndex === index ? line : current,
      ),
    });
  return (
    <section className="rawMaterialGroupEditor">
      <div className="rawMaterialGroupEditorTitle">
        <h3>计重组 {groupIndex + 1}</h3>
        {!readOnly && canRemove && (
          <button
            type="button"
            className="iconButton"
            onClick={onRemove}
            aria-label={`删除计重组 ${groupIndex + 1}`}
          >
            <Trash2 size={16} />
          </button>
        )}
      </div>
      <div className="formGrid rawMaterialGroupForm">
        <label>
          <span>名称</span>
          <AutocompleteInput
            options={options.name}
            value={group.name}
            onChange={(value) => field("name", value)}
            readOnly={readOnly}
            required
          />
        </label>
        <label>
          <span>供货单位</span>
          <AutocompleteInput
            options={options.supplierName}
            value={group.supplierName}
            onChange={(value) => field("supplierName", value)}
            readOnly={readOnly}
            required
          />
        </label>
        <label>
          <span>开单重量（吨）</span>
          <input
            type="text"
            inputMode="decimal"
            placeholder="最多 6 位小数"
            value={group.documentWeight}
            onChange={(event) => field("documentWeight", event.target.value)}
            readOnly={readOnly}
            required
          />
        </label>
        <label>
          <span>单价（元/吨）</span>
          <input
            type="number"
            min="0"
            step="0.01"
            value={group.unitPrice}
            onChange={(event) => field("unitPrice", event.target.value)}
            readOnly={readOnly}
            required
          />
        </label>
        <label>
          <span>金额</span>
          <input
            value={
              preview.amount === null ? "未计算" : formatMoney(preview.amount)
            }
            readOnly
          />
        </label>
        <label>
          <span>过磅重量（吨）</span>
          <input
            type="text"
            inputMode="decimal"
            placeholder="最多 6 位小数"
            value={group.weighbridgeWeight}
            onChange={(event) => field("weighbridgeWeight", event.target.value)}
            readOnly={readOnly}
            required
          />
        </label>
        <label>
          <span>下差（吨）</span>
          <input
            value={formatWeight(
              preview.weightDifference,
              preview.weightDifferenceScale,
            )}
            readOnly
          />
        </label>
      </div>
      <div className="rawMaterialLinesEditor">
        <div className="rawMaterialLinesHeader">
          <strong>规格明细</strong>
          {!readOnly && (
            <button
              type="button"
              className="secondaryButton"
              onClick={() =>
                onChange({
                  ...group,
                  lines: [...group.lines, createLineFormState()],
                })
              }
            >
              <Plus size={15} /> 新增规格
            </button>
          )}
        </div>
        {group.lines.map((line, lineIndex) => (
          <ReceiptLineFields
            key={line.key}
            line={line}
            groupIndex={groupIndex}
            lineIndex={lineIndex}
            onChange={(next) => updateLine(lineIndex, next)}
            onRemove={() =>
              onChange({
                ...group,
                lines: group.lines.filter((_, index) => index !== lineIndex),
              })
            }
            canRemove={group.lines.length > 1}
            options={options}
            readOnly={readOnly}
          />
        ))}
      </div>
    </section>
  );
}

function ReceiptLineFields({
  line,
  groupIndex,
  lineIndex,
  onChange,
  onRemove,
  canRemove,
  options,
  readOnly,
}: {
  line: ReceiptLineFormState;
  groupIndex: number;
  lineIndex: number;
  onChange: (line: ReceiptLineFormState) => void;
  onRemove: () => void;
  canRemove: boolean;
  options: ReceiptAutocompleteOptions;
  readOnly: boolean;
}) {
  return (
    <div className="rawMaterialLineForm">
      <label>
        <span>型号规格</span>
        <AutocompleteInput
          options={options.specification}
          value={line.specification}
          onChange={(value) => onChange({ ...line, specification: value })}
          readOnly={readOnly}
          required
        />
      </label>
      <label>
        <span>单位</span>
        <AutocompleteInput
          options={options.unit}
          value={line.unit}
          onChange={(value) => onChange({ ...line, unit: value })}
          readOnly={readOnly}
          placeholder="根、张、件"
          required
        />
      </label>
      <label>
        <span>数量</span>
        <input
          type="number"
          min="1"
          step="1"
          value={line.quantity}
          onChange={(event) =>
            onChange({ ...line, quantity: event.target.value })
          }
          readOnly={readOnly}
          required
        />
      </label>
      {!readOnly && canRemove && (
        <button
          type="button"
          className="iconButton"
          onClick={onRemove}
          aria-label={`删除第 ${groupIndex + 1} 组第 ${lineIndex + 1} 条规格`}
        >
          <Trash2 size={16} />
        </button>
      )}
    </div>
  );
}

interface ReceiptAutocompleteOptions {
  name: AutocompleteOption[];
  specification: AutocompleteOption[];
  unit: AutocompleteOption[];
  supplierName: AutocompleteOption[];
}

function rawMaterialAutocompleteOptions(
  receipts: readonly RawMaterialReceipt[],
): ReceiptAutocompleteOptions {
  const groups = receipts.flatMap((receipt) => receipt.groups);
  const lines = groups.flatMap((group) => group.lines);
  return {
    name: distinctAutocompleteOptions(groups.map((group) => group.name)),
    specification: distinctAutocompleteOptions(
      lines.map((line) => line.specification),
    ),
    unit: distinctAutocompleteOptions(lines.map((line) => line.unit)),
    supplierName: distinctAutocompleteOptions(
      groups.map((group) => group.supplierName),
    ),
  };
}

function distinctAutocompleteOptions(values: readonly string[]) {
  const seen = new Set<string>();
  const options: AutocompleteOption[] = [];
  for (const value of values) {
    const name = value.trim();
    const normalizedName = name.toLocaleLowerCase();
    if (!name || seen.has(normalizedName)) continue;
    seen.add(normalizedName);
    options.push({ id: options.length, name });
  }
  return options;
}

function createReceiptFormState(): ReceiptFormState {
  return {
    receiptDate: today(),
    vehicleNumber: "",
    groups: [createGroupFormState()],
  };
}

function createGroupFormState(): ReceiptGroupFormState {
  return {
    key: draftKey("group"),
    name: "",
    supplierName: "",
    documentWeight: "",
    unitPrice: "",
    weighbridgeWeight: "",
    lines: [createLineFormState()],
  };
}

function createLineFormState(): ReceiptLineFormState {
  return {
    key: draftKey("line"),
    specification: "",
    unit: "",
    quantity: "1",
  };
}

function receiptFormState(receipt: RawMaterialReceipt): ReceiptFormState {
  return {
    receiptDate: receipt.receiptDate,
    vehicleNumber: receipt.vehicleNumber,
    groups: receipt.groups.map((group) => ({
      key: draftKey("group"),
      id: group.id,
      name: group.name,
      supplierName: group.supplierName,
      documentWeight: formatWeight(
        group.documentWeight,
        group.documentWeightScale,
      ),
      unitPrice: group.unitPrice === null ? "" : group.unitPrice.toFixed(2),
      weighbridgeWeight: formatWeight(
        group.weighbridgeWeight,
        group.weighbridgeWeightScale,
      ),
      lines: group.lines.map((line) => ({
        key: draftKey("line"),
        id: line.id,
        specification: line.specification,
        unit: line.unit,
        quantity: String(line.quantity),
      })),
    })),
  };
}

function receiptPayload(form: ReceiptFormState): RawMaterialReceiptInput {
  return {
    receiptDate: form.receiptDate,
    vehicleNumber: form.vehicleNumber,
    groups: form.groups.map((group) => ({
      id: group.id,
      name: group.name,
      supplierName: group.supplierName,
      documentWeight: group.documentWeight,
      unitPrice: Number(group.unitPrice),
      weighbridgeWeight: group.weighbridgeWeight,
      lines: group.lines.map((line) => ({
        id: line.id,
        specification: line.specification,
        unit: line.unit,
        quantity: Number(line.quantity),
      })),
    })),
  };
}

function groupPreview(group: ReceiptGroupFormState) {
  const documentWeightInput = parseRawMaterialWeight(group.documentWeight);
  const documentWeight = documentWeightInput?.value ?? 0;
  const unitPrice =
    group.unitPrice.trim() === "" ? null : Number(group.unitPrice) || 0;
  const weighbridgeWeightInput = parseRawMaterialWeight(
    group.weighbridgeWeight,
  );
  const weighbridgeWeight = weighbridgeWeightInput?.value ?? 0;
  const documentWeightScale = documentWeightInput?.scale ?? 0;
  const weighbridgeWeightScale = weighbridgeWeightInput?.scale ?? 0;
  const weightDifferenceScale = maxRawMaterialWeightScale([
    documentWeightScale,
    weighbridgeWeightScale,
  ]);
  return {
    documentWeight,
    documentWeightScale,
    unitPrice,
    amount: unitPrice === null ? null : round(documentWeight * unitPrice, 2),
    weighbridgeWeight,
    weighbridgeWeightScale,
    weightDifference: round(weighbridgeWeight - documentWeight, 6),
    weightDifferenceScale,
  };
}

function receiptPreview(form: ReceiptFormState) {
  const groups = form.groups.map(groupPreview);
  const documentWeight = round(
    groups.reduce((sum, group) => sum + group.documentWeight, 0),
    6,
  );
  const documentWeightScale = maxRawMaterialWeightScale(
    groups.map((group) => group.documentWeightScale),
  );
  const weighbridgeWeight = round(
    groups.reduce((sum, group) => sum + group.weighbridgeWeight, 0),
    6,
  );
  const weighbridgeWeightScale = maxRawMaterialWeightScale(
    groups.map((group) => group.weighbridgeWeightScale),
  );
  return {
    documentWeight,
    documentWeightScale,
    weighbridgeWeight,
    weighbridgeWeightScale,
    weightDifference: round(weighbridgeWeight - documentWeight, 6),
    weightDifferenceScale: maxRawMaterialWeightScale([
      documentWeightScale,
      weighbridgeWeightScale,
    ]),
    knownAmount: round(
      groups.reduce((sum, group) => sum + (group.amount ?? 0), 0),
      2,
    ),
    unpricedGroupCount: groups.filter((group) => group.unitPrice === null)
      .length,
  };
}

function auditSummary(audit: RawMaterialReceiptAudit) {
  if (!audit.before) return "首次创建原材料入库记录。";
  const changes: string[] = [];
  if (audit.before.receiptDate !== audit.after.receiptDate)
    changes.push(
      `日期：${audit.before.receiptDate} → ${audit.after.receiptDate}`,
    );
  if (audit.before.vehicleNumber !== audit.after.vehicleNumber)
    changes.push(
      `车牌号：${audit.before.vehicleNumber || "未填写"} → ${audit.after.vehicleNumber || "未填写"}`,
    );
  if (
    JSON.stringify(audit.before.groups) !== JSON.stringify(audit.after.groups)
  )
    changes.push("计重组或规格明细发生变化");
  if (audit.before.weighbridgeWeight !== audit.after.weighbridgeWeight)
    changes.push(
      `过磅重量合计：${formatWeight(audit.before.weighbridgeWeight, audit.before.weighbridgeWeightScale)} → ${formatWeight(audit.after.weighbridgeWeight, audit.after.weighbridgeWeightScale)}`,
    );
  return changes.length ? changes.join("；") : "保存记录，业务字段未发生变化。";
}

async function invalidateRawMaterialQueries(
  queryClient: ReturnType<typeof useQueryClient>,
  selectedId?: number,
) {
  const invalidations = [
    queryClient.invalidateQueries({ queryKey: ["rawMaterialReceipts"] }),
    queryClient.invalidateQueries({ queryKey: ["supplierOptions"] }),
  ];
  if (selectedId) {
    invalidations.push(
      queryClient.invalidateQueries({
        queryKey: ["rawMaterialReceiptHistory", selectedId],
      }),
    );
  }
  await Promise.all(invalidations);
}

function draftKey(prefix: string) {
  draftKeySequence += 1;
  return `${prefix}-${draftKeySequence}`;
}

function currentMonthRange() {
  const value = new Date();
  const year = value.getFullYear();
  const month = String(value.getMonth() + 1).padStart(2, "0");
  const lastDay = new Date(year, value.getMonth() + 1, 0).getDate();
  return {
    startDate: `${year}-${month}-01`,
    endDate: `${year}-${month}-${String(lastDay).padStart(2, "0")}`,
  };
}

function today() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

function formatWeight(value: number, scale: number) {
  return formatRawMaterialWeight(value, scale);
}

function receiptWeightError(form: ReceiptFormState) {
  for (const [index, group] of form.groups.entries()) {
    if (!parseRawMaterialWeight(group.documentWeight))
      return `第 ${index + 1} 个计重组的开单重量必须为大于 0 且最多 6 位小数的数字`;
    if (!parseRawMaterialWeight(group.weighbridgeWeight))
      return `第 ${index + 1} 个计重组的过磅重量必须为大于 0 且最多 6 位小数的数字`;
  }
  return "";
}

function formatMoney(value: number) {
  return value.toFixed(2);
}

function round(value: number, digits: number) {
  const factor = 10 ** digits;
  return Math.round((value + Number.EPSILON) * factor) / factor;
}

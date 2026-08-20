import { z } from "zod";
import { parseRawMaterialWeight } from "./weight";

const trimmedText = z.string().trim();
const optionalText = trimmedText.optional();
const positiveInteger = z.coerce.number().int().positive();
const positiveQuantity = z.coerce
  .number()
  .finite()
  .positive()
  .multipleOf(0.001, "数量最多支持 3 位小数");
const nonNegativeNumber = z.coerce.number().finite().nonnegative();
const rawMaterialWeight = z
  .union([z.string(), z.number().finite()])
  .refine((value) => parseRawMaterialWeight(value) !== null, {
    message: "重量必须为大于 0 且最多 6 位小数的数字",
  });
const rawMaterialUnitPrice = z.preprocess(
  (value) =>
    value === null ||
    value === undefined ||
    (typeof value === "string" && value.trim() === "")
      ? undefined
      : value,
  nonNegativeNumber,
);
const isoDate = trimmedText.regex(
  /^\d{4}-\d{2}-\d{2}$/,
  "日期格式必须为 YYYY-MM-DD",
);

export const loginInputSchema = z.object({
  username: trimmedText,
  password: z.string(),
});

export const userInputSchema = z.object({
  username: optionalText,
  displayName: optionalText,
  departmentId: positiveInteger.optional(),
  password: z.string().optional(),
});

export const userUpdateInputSchema = z.object({
  displayName: optionalText,
  departmentId: positiveInteger.optional(),
  active: z.boolean().optional(),
});

export const userPasswordInputSchema = z.object({
  password: z.string().optional(),
});

export const itemInputSchema = z.object({
  id: positiveInteger.optional(),
  name: trimmedText,
  sku: optionalText,
  category: trimmedText,
  unit: trimmedText,
  minStock: z.coerce.number().int().nonnegative().optional(),
  requiresRecycling: z.boolean().optional(),
  notes: optionalText,
});

export const manualInboundInputSchema = z.object({
  itemId: positiveInteger.optional(),
  itemName: optionalText,
  sku: optionalText,
  category: trimmedText,
  unit: trimmedText,
  quantity: positiveInteger,
  unitPrice: nonNegativeNumber.optional(),
  supplierName: trimmedText.min(1, "供应商不能为空"),
  totalAmount: nonNegativeNumber,
  purchasedAt: optionalText,
  requiresRecycling: z.boolean({ error: "回收属性必须填写" }),
  notes: optionalText,
});

export const purchaseInboundUpdateInputSchema = manualInboundInputSchema.extend(
  {
    quantity: positiveQuantity,
    changeReason: trimmedText.min(1, "修改原因不能为空"),
  },
);

const rawMaterialReceiptLineInputSchema = z.object({
  id: positiveInteger.optional(),
  specification: trimmedText.min(1, "型号规格不能为空"),
  unit: trimmedText.min(1, "单位不能为空"),
  quantity: positiveInteger,
});

const rawMaterialReceiptGroupInputSchema = z.object({
  id: positiveInteger.optional(),
  name: trimmedText.min(1, "名称不能为空"),
  supplierName: trimmedText.min(1, "供货单位不能为空"),
  documentWeight: rawMaterialWeight,
  unitPrice: rawMaterialUnitPrice,
  weighbridgeWeight: rawMaterialWeight,
  lines: z
    .array(rawMaterialReceiptLineInputSchema)
    .min(1, "每个计重组至少需要一条规格明细"),
});

export const rawMaterialReceiptInputSchema = z.object({
  receiptDate: isoDate,
  vehicleNumber: trimmedText
    .min(1, "车牌号不能为空")
    .max(64, "车牌号不能超过 64 个字符"),
  groups: z
    .array(rawMaterialReceiptGroupInputSchema)
    .min(1, "至少需要一个计重组"),
});

export const rawMaterialReceiptFiltersSchema = z
  .object({
    startDate: isoDate.optional(),
    endDate: isoDate.optional(),
  })
  .refine(
    ({ startDate, endDate }) => !startDate || !endDate || startDate <= endDate,
    { message: "开始日期不能晚于结束日期" },
  );

export const outboundInputSchema = z.object({
  itemId: positiveInteger,
  quantity: positiveQuantity,
  outboundAt: optionalText,
  usagePersonName: optionalText,
  reason: optionalText,
  notes: optionalText,
  mode: z.enum(["consume", "transfer"]).optional(),
  toDepartmentId: positiveInteger.optional(),
});

export const batchOutboundInputSchema = z.object({
  items: z
    .array(z.object({ itemId: positiveInteger, quantity: positiveQuantity }))
    .min(1, "请至少选择一件商品")
    .refine(
      (items) =>
        new Set(items.map((item) => item.itemId)).size === items.length,
      "批量出库商品不能重复",
    ),
  outboundAt: optionalText,
  usagePersonName: optionalText,
  notes: optionalText,
  mode: z.enum(["consume", "transfer"]).optional(),
  toDepartmentId: positiveInteger.optional(),
});

export const productOutboundInputSchema = z.object({
  productName: trimmedText,
  projectName: trimmedText,
  finishedQuantity: positiveInteger.optional(),
  outboundAt: optionalText,
  notes: optionalText,
  components: z
    .array(z.object({ itemId: positiveInteger, quantity: positiveQuantity }))
    .min(1),
});

export const productOutboundDraftInputSchema = productOutboundInputSchema;

export const recoverRecyclingRecordInputSchema = z.object({
  recoveredAt: optionalText,
  quantity: positiveQuantity,
});

export const recoverRecyclingRecordGroupInputSchema =
  recoverRecyclingRecordInputSchema.extend({
    recordIds: z.array(positiveInteger).min(1),
  });

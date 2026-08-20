export function confirmRegistration(message: string) {
  if (message.includes("成品") || message.includes("鎴愬搧"))
    return window.confirm(
      `${message}\n保存后只会预留库存，最终确认后才会正式扣减库存。`,
    );
  return window.confirm(`${message}\n确认后会立即写入库存记录。`);
}

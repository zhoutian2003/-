import { Eye, EyeOff, KeyRound, type LucideIcon } from "lucide-react";
import { useState } from "react";
import type { ChangeEvent, FormEvent, ReactNode } from "react";
import type { WarehouseView } from "../app/warehouseQueries";

export type NavItem = {
  id: WarehouseView;
  label: string;
  icon: LucideIcon;
  boss?: boolean;
  warehouse?: boolean;
  production?: boolean;
  bossOrWarehouse?: boolean;
  writable?: boolean;
};

export function BrandMark() {
  return (
    <span className="brandMark" aria-hidden="true">
      XX
    </span>
  );
}

export function NavButton({
  item,
  active,
  onClick,
}: {
  item: NavItem;
  active: boolean;
  onClick: () => void;
}) {
  const Icon = item.icon;
  return (
    <button
      type="button"
      className={active ? "active" : ""}
      onClick={onClick}
      title={item.label}
    >
      <Icon size={18} strokeWidth={1.85} />
      <span>{item.label}</span>
    </button>
  );
}

export function ViewPane({
  active,
  children,
}: {
  active: boolean;
  children: ReactNode;
}) {
  return (
    <div className="viewPane" hidden={!active}>
      {children}
    </div>
  );
}

export function LoginScreen({
  onLogin,
}: {
  onLogin: (username: string, password: string) => Promise<void>;
}) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      await onLogin(username, password);
    } catch (err) {
      setError(err instanceof Error ? err.message : "登录失败");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="loginShell">
      <form className="loginPanel" onSubmit={submit}>
        <div className="loginBrand">
          <BrandMark />
          <div>
            <strong>库房管理</strong>
            <span>XX公司</span>
          </div>
        </div>
        <Field label="用户名">
          <input
            value={username}
            onChange={(event) => setUsername(event.target.value)}
            autoFocus
            required
          />
        </Field>
        <Field label="密码">
          <PasswordInput
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            required
          />
        </Field>
        {error && (
          <Notice tone="error" message={error} onClose={() => setError("")} />
        )}
        <button type="submit" disabled={busy}>
          <KeyRound size={17} />
          登录
        </button>
      </form>
    </div>
  );
}

export function PasswordInput({
  value,
  onChange,
  minLength,
  maxLength,
  required,
  disabled,
  placeholder,
}: {
  value: string;
  onChange: (event: ChangeEvent<HTMLInputElement>) => void;
  minLength?: number;
  maxLength?: number;
  required?: boolean;
  disabled?: boolean;
  placeholder?: string;
}) {
  const [visible, setVisible] = useState(false);
  const Icon = visible ? EyeOff : Eye;

  return (
    <div className="passwordInput">
      <input
        type={visible ? "text" : "password"}
        value={value}
        onChange={onChange}
        minLength={minLength}
        maxLength={maxLength}
        required={required}
        disabled={disabled}
        placeholder={placeholder}
      />
      <button
        type="button"
        className="passwordToggleButton"
        onClick={() => setVisible((current) => !current)}
        disabled={disabled}
        aria-label={visible ? "隐藏密码" : "显示密码"}
        title={visible ? "隐藏密码" : "显示密码"}
      >
        <Icon size={16} />
      </button>
    </div>
  );
}

export function Summary({
  label,
  value,
}: {
  label: string;
  value: number | string;
}) {
  return (
    <div className="summary">
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

export function Notice({
  tone,
  message,
  onClose,
}: {
  tone: "ok" | "error";
  message: string;
  onClose: () => void;
}) {
  return (
    <div className={`notice ${tone}`}>
      <span>{message}</span>
      <button type="button" className="noticeClose" onClick={onClose}>
        ×
      </button>
    </div>
  );
}

export function Field({
  label,
  children,
  className,
}: {
  label: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <label className={className}>
      <span>{label}</span>
      {children}
    </label>
  );
}

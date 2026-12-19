import type { RefObject } from "react";

type Props = {
  applied: string;
  onApply: (query: string) => void;
  placeholder: string;
  label: string;
  inputRef?: RefObject<HTMLInputElement | null>;
};

/** Instant filter. Esc clears the query while the field is focused. */
export default function NameSearch({
  applied,
  onApply,
  placeholder,
  label,
  inputRef,
}: Props) {
  return (
    <div className="name-search">
      <input
        ref={inputRef}
        className="name-filter-inline"
        value={applied}
        onChange={(event) => onApply(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape" && applied) {
            event.preventDefault();
            event.stopPropagation();
            onApply("");
          }
        }}
        placeholder={placeholder}
        aria-label={label}
        title="Ctrl+F 聚焦搜索，Esc 清空"
      />
    </div>
  );
}

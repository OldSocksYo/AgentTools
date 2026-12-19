import type { RefObject } from "react";

type Props = {
  applied: string;
  onApply: (query: string) => void;
  onReset: () => void;
  placeholder: string;
  label: string;
  inputRef?: RefObject<HTMLInputElement | null>;
};

/** The visible text is the filter. 重置 clears the query and the type filters. */
export default function NameSearch({
  applied,
  onApply,
  onReset,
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
          if (event.key === "Enter") {
            event.preventDefault();
            onApply(applied);
          }
        }}
        placeholder={placeholder}
        aria-label={label}
      />
      <button type="button" className="name-search-go" onClick={() => onApply(applied)}>
        搜索
      </button>
      <button
        type="button"
        className="name-search-reset"
        onClick={() => {
          onApply("");
          onReset();
        }}
      >
        重置
      </button>
    </div>
  );
}

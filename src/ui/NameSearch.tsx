import { useEffect, useState, type RefObject } from "react";

type Props = {
  applied: string;
  onApply: (query: string) => void;
  onReset: () => void;
  placeholder: string;
  label: string;
  inputRef?: RefObject<HTMLInputElement | null>;
};

/** Draft stays local until Enter or 搜索. 重置 clears the query and the type filters. */
export default function NameSearch({
  applied,
  onApply,
  onReset,
  placeholder,
  label,
  inputRef,
}: Props) {
  const [draft, setDraft] = useState(applied);

  useEffect(() => {
    setDraft(applied);
  }, [applied]);

  return (
    <div className="name-search">
      <input
        ref={inputRef}
        className="name-filter-inline"
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            onApply(draft);
          }
        }}
        placeholder={placeholder}
        aria-label={label}
      />
      <button type="button" className="name-search-go" onClick={() => onApply(draft)}>
        搜索
      </button>
      <button
        type="button"
        className="name-search-reset"
        onClick={() => {
          setDraft("");
          onApply("");
          onReset();
        }}
      >
        重置
      </button>
    </div>
  );
}

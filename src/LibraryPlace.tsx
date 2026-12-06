import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";

export type LibraryPlaceInfo = {
  libraryPath: string;
  librarySkillCount: number;
  portableLibraryPath: string;
  portableSkillCount: number;
  libraryPlacesDiffer: boolean;
  libraryChoiceSettled: boolean;
};

type Props = {
  place: LibraryPlaceInfo;
  onUpdated: (place: LibraryPlaceInfo) => void;
  onError: (message: string | null) => void;
};

export default function LibraryPlace({ place, onUpdated, onError }: Props) {
  const [busy, setBusy] = useState(false);
  const [reviewing, setReviewing] = useState(false);

  useEffect(() => {
    setReviewing(false);
  }, [place.libraryPath, place.portableLibraryPath, place.libraryChoiceSettled]);

  const showChoice =
    place.libraryPlacesDiffer && (!place.libraryChoiceSettled || reviewing);

  async function choose(command: "keep_current_library" | "use_portable_library") {
    if (busy) {
      return;
    }
    setBusy(true);
    try {
      const next = await invoke<LibraryPlaceInfo>(command);
      setReviewing(false);
      onUpdated(next);
      onError(null);
    } catch (e) {
      onError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="library-place">
      <div className="library-strip" role="status">
        <span className="library-strip-label">当前库</span>
        <span className="library-strip-path" title={place.libraryPath}>
          {place.libraryPath}
        </span>
        <span className="library-strip-count">{place.librarySkillCount} 个技能</span>
        {place.libraryPlacesDiffer && place.libraryChoiceSettled && !reviewing ? (
          <button
            type="button"
            className="btn ghost compact library-strip-other"
            title={place.portableLibraryPath}
            onClick={() => setReviewing(true)}
          >
            旁边的 data · {place.portableSkillCount}
          </button>
        ) : null}
      </div>
      {showChoice ? (
        <section className="library-choice" aria-label="选择库文件夹">
          <p>
            当前库有 {place.librarySkillCount} 个技能。这个程序旁边的 data 有{" "}
            {place.portableSkillCount} 个技能。改用只更换本机档案里的库路径，文件留在原来的位置。
          </p>
          <div className="library-choice-paths">
            <div className="library-choice-line" title={place.libraryPath}>
              <span>现在</span>
              <span className="library-choice-path">{place.libraryPath}</span>
            </div>
            <div className="library-choice-line" title={place.portableLibraryPath}>
              <span>旁边</span>
              <span className="library-choice-path">{place.portableLibraryPath}</span>
            </div>
          </div>
          <div className="library-choice-actions">
            {place.libraryChoiceSettled ? (
              <button
                type="button"
                className="btn ghost"
                disabled={busy}
                onClick={() => setReviewing(false)}
              >
                收起
              </button>
            ) : null}
            <button
              type="button"
              className="btn secondary"
              disabled={busy}
              onClick={() => void choose("keep_current_library")}
            >
              继续用现在的库
            </button>
            <button
              type="button"
              className="btn secondary"
              disabled={busy}
              onClick={() => void choose("use_portable_library")}
            >
              改用旁边的 data
            </button>
          </div>
        </section>
      ) : null}
    </div>
  );
}

import assert from "node:assert/strict";
import { test } from "node:test";
import {
  libraryInstallSecretsError,
  partitionLibraryInstallRows,
} from "./libraryInstall.ts";

test("library batch install keeps secrets-missing rows visible instead of dropping them", () => {
  const rows = [
    { name: "ready", secretsMissing: false },
    { name: "needs-key", secretsMissing: true },
  ];
  const { installable, blocked } = partitionLibraryInstallRows(rows);
  assert.deepEqual(
    installable.map((row) => row.name),
    ["ready"],
  );
  assert.deepEqual(
    blocked.map((row) => row.name),
    ["needs-key"],
  );
  assert.match(libraryInstallSecretsError(["needs-key"]), /needs-key/);
});

test("library batch install with only secrets-missing rows has nothing installable", () => {
  const { installable, blocked } = partitionLibraryInstallRows([
    { name: "needs-key", secretsMissing: true },
  ]);
  assert.equal(installable.length, 0);
  assert.equal(blocked.length, 1);
});

"use client";

import { useEffect, useState, type CSSProperties } from "react";
import { useTranslations } from "next-intl";
import { ErrorDiagnosticsInline } from "@/components/error-notice";
import { Plus } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Dialog } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Input, Select } from "@/components/ui/input";
import { ListRow, ListRows, useListRowsLayout } from "@/components/ui/list-rows";
import { LoadingSkeleton } from "@/components/ui/loading-skeleton";
import { Notice } from "@/components/ui/notice";
import { RowActionsMenu } from "@/components/ui/row-actions-menu";
import { SearchField } from "@/components/ui/search-field";
import { EmptyState } from "@/components/ui/state-block";
import { Table, TableRow, TableActionsCell } from "@/components/ui/table";
import { useDirtyCloseGuard } from "@/components/ui/use-dirty-close";
import {
  AdminAccessError,
  fetchDepartments,
  saveDepartment,
  type Department,
  type DepartmentDirectory,
} from "@/lib/admin-access-api";

export function directoryError(error: unknown, fallback: "deleteFailed" | "retireFailed" | "failed" = "failed") {
  if (error instanceof AdminAccessError) {
    if (error.status === 401) return "signInAgain";
    if (error.status === 403) return "actionDenied";
    switch (error.code) {
      case "retirement_unconfirmed":
        return "retireUnconfirmed";
      case "retirement_interrupted":
        return "retireInterrupted";
      case "group_subagent_grant":
        return "groupSubagent";
      case "not_rule_group":
      case "group_not_found":
      case "local_directory_disabled":
        return fallback === "deleteFailed" ? "deleteMissing" : fallback;
      case "department_duplicate":
        return "unitDuplicate";
      case "department_name":
        return "unitNameRequired";
      case "department_cycle":
        return "unitCycle";
      case "department_children":
        return "unitChildren";
      case "department_missing":
        return "unitMissing";
      case "department_stale":
        return "treeStale";
      case "departments_disabled":
        return "treeDisabled";
      case "preview_stale":
        return "previewStale";
      case "stale_revision":
        return fallback === "deleteFailed" ? "deleteStale" : "stale";
      case "manager_cycle":
        return "cycle";
      case "manager_not_in_team":
        return "managerMissing";
      case "member_not_found":
        return "memberMissing";
      case "empty_rule":
        return "conditionsHint";
    }
    if (error.status === 409 && fallback === "failed") return "duplicate";
  }
  return fallback;
}

export function useDepartments(teamId: string, enabled: boolean) {
  const [directory, setDirectory] = useState<DepartmentDirectory | null>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    setDirectory(null);
    setError("");
    if (!enabled) return;
    void fetchDepartments(teamId)
      .then((result) => {
        if (active) setDirectory(result);
      })
      .catch((err) => {
        if (active) setError(directoryError(err));
      });
    return () => {
      active = false;
    };
  }, [teamId, enabled, attempt]);
  return { directory, error, reload: () => setAttempt((n) => n + 1) };
}

type Editor = { unit?: Department; parent?: Department; retire?: boolean };

function DepartmentDialog({
  teamId,
  directory,
  editor,
  close,
  refresh,
}: {
  teamId: string;
  directory: DepartmentDirectory;
  editor: Editor;
  close: () => void;
  refresh: () => void;
}) {
  const t = useTranslations("localDirectory");
  const { unit, parent, retire } = editor;
  const [name, setName] = useState(unit?.name ?? "");
  const initialParent = unit?.parent_id ?? parent?.id ?? "";
  const [parentId, setParentId] = useState(initialParent);
  const [failure, setFailure] = useState<unknown>();
  const [busy, setBusy] = useState(false);
  const error = failure ? directoryError(failure, retire ? "retireFailed" : "failed") : "";
  const dirty = name !== (unit?.name ?? "") || parentId !== initialParent;
  const { requestClose, guardDialog } = useDirtyCloseGuard(dirty && !busy, close);
  const excluded = new Set([unit?.id]);
  for (const item of directory.items) {
    if (item.parent_id && excluded.has(item.parent_id)) excluded.add(item.id);
  }
  const stale = error === "treeStale" || error === "unitMissing" || error === "retireUnconfirmed";
  const notice = error && (
    <>
      <Notice tone="error">{t(error)}</Notice>
      <ErrorDiagnosticsInline error={failure} surface="settings" />
    </>
  );

  async function save() {
    if (busy) return;
    setBusy(true);
    setFailure(undefined);
    try {
      await saveDepartment(teamId, {
        department_id: unit?.id ?? null,
        name: name.trim(),
        parent_id: parentId || null,
        revision: directory.revision,
        retire: Boolean(retire),
      });
      refresh();
    } catch (err) {
      setFailure(err);
    } finally {
      setBusy(false);
    }
  }

  if (retire && unit) {
    const hasChildren = excluded.size > 1;
    return (
      <ConfirmDialog
        role="alertdialog"
        title={t("retireFor", { path: unit.path })}
        description={t("retireHint", { count: unit.member_count })}
        busy={busy}
        confirmLabel={t("retire")}
        cancelLabel={stale ? t("reload") : t("cancel")}
        onCancel={stale ? refresh : close}
        onConfirm={() => void save()}
        confirmDisabled={hasChildren || stale}
        confirmDisabledReason={hasChildren ? t("unitChildren") : undefined}
      >
        {notice}
      </ConfirmDialog>
    );
  }
  return (
    <>
      <Dialog
        title={unit ? t("unitEditFor", { path: unit.path }) : t("unitCreate")}
        busy={busy}
        onClose={requestClose}
        footer={
          <>
            <Button disabled={busy} onClick={requestClose}>
              {t("cancel")}
            </Button>
            <Button variant="primary" disabled={busy || !dirty || !name.trim() || stale} onClick={() => void save()}>
              {t("save")}
            </Button>
          </>
        }
      >
        <fieldset className="local-directory-fields" disabled={busy}>
          <Field id="department-name" label={t("unitName")} required>
            <Input value={name} maxLength={200} onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field id="department-parent" label={t("parent")}>
            <Select value={parentId} onChange={(e) => setParentId(e.target.value)}>
              <option value="">{t("root")}</option>
              {directory.items
                .filter((item) => !excluded.has(item.id))
                .map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.path}
                  </option>
                ))}
            </Select>
          </Field>
          {unit && parentId !== initialParent && <Notice>{t("moveHint")}</Notice>}
          {notice}
        </fieldset>
      </Dialog>
      {guardDialog}
    </>
  );
}

export function DepartmentsPanel({ teamId }: { teamId: string }) {
  const t = useTranslations("localDirectory");
  const { directory, error, reload } = useDepartments(teamId, true);
  const [query, setQuery] = useState("");
  const [editor, setEditor] = useState<Editor | null>(null);
  const compact = useListRowsLayout();
  if (error)
    return (
      <Notice tone="error">
        {t(error)} <Button onClick={reload}>{t("reload")}</Button>
      </Notice>
    );
  if (!directory) return <LoadingSkeleton rows={3} label={t("loading")} />;
  const filter = query.trim().toLocaleLowerCase();
  const rows = directory.items.filter((d) => d.path.toLocaleLowerCase().includes(filter));

  function actions(unit: Department) {
    return (
      <RowActionsMenu
        label={t("unitActions", { path: unit.path })}
        actions={[
          { id: "edit", label: t("unitEdit"), onSelect: () => setEditor({ unit }) },
          { id: "child", label: t("addChild"), onSelect: () => setEditor({ parent: unit }) },
          { id: "retire", label: t("retire"), danger: true, onSelect: () => setEditor({ unit, retire: true }) },
        ]}
      />
    );
  }

  return (
    <>
      <div className="people-list-toolbar">
        <SearchField label={t("unitSearch")} value={query} onChange={setQuery} />
        <Button variant="primary" icon={Plus} onClick={() => setEditor({})}>
          {t("unitCreate")}
        </Button>
      </div>
      <p className="people-role-note">{t("unitHelp")}</p>
      {!rows.length ? (
        <EmptyState
          kind={filter ? "no-match" : "empty"}
          layout="list"
          title={filter ? t("unitNoMatch") : t("unitEmpty")}
        />
      ) : compact ? (
        <ListRows label={t("departments")}>
          {rows.map((unit) => (
            <ListRow
              key={unit.id}
              title={unit.path}
              subtitle={t("directCount", { count: unit.member_count })}
              onOpen={() => setEditor({ unit })}
              actions={actions(unit)}
            />
          ))}
        </ListRows>
      ) : (
        <Table frame={false} label={t("departments")}>
          <thead>
            <tr>
              <th>{t("department")}</th>
              <th>{t("directMembers")}</th>
              <th aria-label={t("unitEdit")} />
            </tr>
          </thead>
          <tbody>
            {rows.map((unit) => (
              <TableRow key={unit.id} onOpen={() => setEditor({ unit })}>
                <td>
                  <span
                    className="department-node"
                    style={{ "--department-depth": filter ? 0 : Math.min(10, unit.depth) } as CSSProperties}
                  >
                    {filter ? unit.path : unit.name}
                  </span>
                </td>
                <td>{unit.member_count}</td>
                <TableActionsCell>{actions(unit)}</TableActionsCell>
              </TableRow>
            ))}
          </tbody>
        </Table>
      )}
      {editor && (
        <DepartmentDialog
          teamId={teamId}
          directory={directory}
          editor={editor}
          close={() => {
            setEditor(null);
            reload();
          }}
          refresh={() => {
            setEditor(null);
            setQuery("");
            reload();
          }}
        />
      )}
    </>
  );
}

"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Input, Select } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { useDirtyCloseGuard } from "@/components/ui/use-dirty-close";
import { directoryError, useDepartments } from "./departments";
import { Notice } from "@/components/ui/notice";
import { GrantTarget, teamMemberOptions } from "./resource-grant-form";
import {
  createAccessGroup,
  fetchOrganizationProfile,
  previewGroupRule,
  previewOrganizationProfile,
  type ProfileImpact,
  saveGroupRule,
  saveOrganizationProfile,
  type AccessGroup,
  type OrganizationProfile,
  type RuleConditions,
  type RulePreview,
} from "@/lib/admin-access-api";

function OrganizationFields({
  value,
  onChange,
  byName = false,
}: {
  value: RuleConditions;
  onChange: (value: RuleConditions) => void;
  byName?: boolean;
}) {
  const t = useTranslations("localDirectory");
  return (
    <>
      {!value.department_id && (
        <Field id="org-department" label={t(byName ? "byName" : "department")}>
          <Input
            maxLength={200}
            value={value.department}
            onChange={(event) => onChange({ ...value, department: event.target.value })}
          />
        </Field>
      )}
      <Field id="org-title" label={t("title")}>
        <Input
          maxLength={200}
          value={value.title}
          onChange={(event) => onChange({ ...value, title: event.target.value })}
        />
      </Field>
    </>
  );
}

export function RuleSummary({
  teamId,
  rule,
  departmentsEnabled,
}: {
  teamId: string;
  rule: RuleConditions;
  departmentsEnabled: boolean;
}) {
  const t = useTranslations("localDirectory");
  const { directory, error } = useDepartments(teamId, Boolean(rule.department_id && departmentsEnabled));
  const path = directory?.items.find((item) => item.id === rule.department_id)?.path;
  const label = rule.department_id
    ? !departmentsEnabled
      ? t("treeDisabled")
      : error
        ? t(error)
        : directory
          ? (path ?? t("unitMissing"))
          : t("loading")
    : departmentsEnabled && rule.department
      ? [t("byName"), rule.department].join(" · ")
      : rule.department;
  return (
    <p>
      {[t("ruleGroup"), label, rule.include_descendants && t("descendants"), rule.title].filter(Boolean).join(" · ")}
    </p>
  );
}

export function OrganizationProfileDialog({
  teamId,
  departmentsEnabled = false,
  memberId,
  name,
  onClose,
}: {
  teamId: string;
  departmentsEnabled?: boolean;
  memberId: string;
  name: string;
  onClose: () => void;
}) {
  const t = useTranslations("localDirectory");
  const tree = useDepartments(teamId, departmentsEnabled);
  const [initial, setInitial] = useState<OrganizationProfile | null>(null);
  const [profile, setProfile] = useState<OrganizationProfile | null>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const dirty = Boolean(profile && JSON.stringify(profile) !== JSON.stringify(initial));
  const { requestClose, guardDialog } = useDirtyCloseGuard(dirty && !busy, onClose);
  const [impact, setImpact] = useState<{ draft: OrganizationProfile; result: ProfileImpact } | null>(null);
  const [impactError, setImpactError] = useState("");
  const blocked = departmentsEnabled && !tree.directory;
  const loadError = error || tree.error || impactError;
  const ids = profile?.department_ids ?? [];
  const needsPreview = Boolean(
    departmentsEnabled &&
    profile &&
    initial &&
    (profile.department !== initial.department ||
      profile.title !== initial.title ||
      JSON.stringify(ids) !== JSON.stringify(initial.department_ids ?? [])),
  );
  const changes = impact?.draft === profile ? impact.result : null;
  useEffect(() => {
    setImpactError("");
    if (!profile || !needsPreview || !tree.directory) return;
    let active = true;
    const directory_revision = tree.directory.revision;
    const timer = window.setTimeout(() => {
      const { department, title, manager_id, revision, department_ids } = profile;
      void previewOrganizationProfile(teamId, memberId, {
        department,
        title,
        manager_id,
        revision,
        department_ids: department_ids ?? [],
        directory_revision,
      })
        .then((result) => {
          if (active) setImpact({ draft: profile, result });
        })
        .catch((err) => {
          if (active) setImpactError(directoryError(err));
        });
    }, 200);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [teamId, memberId, needsPreview, profile, tree.directory]);
  useEffect(() => {
    let active = true;
    setProfile(null);
    setError("");
    void fetchOrganizationProfile(teamId, memberId)
      .then((value) => {
        if (active) {
          setInitial(value);
          setProfile(value);
        }
      })
      .catch((err) => {
        if (active) setError(directoryError(err));
      });
    return () => {
      active = false;
    };
  }, [teamId, memberId, attempt]);

  async function save() {
    if (!profile || busy || blocked) return;
    setBusy(true);
    setError("");
    try {
      const { department, title, manager_id, revision } = profile;
      await saveOrganizationProfile(teamId, memberId, {
        department,
        title,
        manager_id,
        revision,
        ...(departmentsEnabled ? { department_ids: ids, directory_revision: tree.directory?.revision } : {}),
      });
      onClose();
    } catch (err) {
      setError(directoryError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Dialog
        title={t("profileFor", { name })}
        onClose={requestClose}
        busy={busy}
        footer={
          <>
            <Button onClick={requestClose} disabled={busy}>
              {t("cancel")}
            </Button>
            <Button
              variant="primary"
              disabled={
                !profile ||
                busy ||
                blocked ||
                (needsPreview && !changes) ||
                error === "stale" ||
                error === "treeStale" ||
                error === "unitMissing"
              }
              onClick={() => void save()}
            >
              {t("save")}
            </Button>
          </>
        }
      >
        {loadError && (
          <Notice tone="error">
            {t(loadError)}{" "}
            <Button
              onClick={() => {
                tree.reload();
                setAttempt((n) => n + 1);
              }}
            >
              {t("reload")}
            </Button>
          </Notice>
        )}
        {(!profile || blocked) && !loadError && <p role="status">{t("loading")}</p>}
        {profile && !blocked && (
          <fieldset disabled={busy} className="local-directory-fields">
            <p>{t("profileHint")}</p>
            {tree.directory && (
              <>
                {tree.directory.items.length ? (
                  <fieldset className="department-options">
                    <legend>{t("departments")}</legend>
                    {tree.directory.items.map((item) => (
                      <Checkbox
                        key={item.id}
                        checked={ids.includes(item.id)}
                        label={item.path}
                        onCheckedChange={(checked) =>
                          setProfile({
                            ...profile,
                            department_ids: checked ? [...ids, item.id] : ids.filter((id) => id !== item.id),
                          })
                        }
                      />
                    ))}
                  </fieldset>
                ) : (
                  <p>{t("unitEmpty")}</p>
                )}
                <p>{t("legacyHint")}</p>
              </>
            )}
            <OrganizationFields
              byName={departmentsEnabled}
              value={profile}
              onChange={(values) => setProfile({ ...profile, ...values })}
            />
            <GrantTarget
              label={t("manager")}
              searchLabel={t("findMember")}
              load={teamMemberOptions}
              value={
                profile.manager_id
                  ? { id: profile.manager_id, label: profile.manager_label || profile.manager_id }
                  : null
              }
              onChange={(option) =>
                setProfile({ ...profile, manager_id: option?.id || null, manager_label: option?.label || null })
              }
            />
            {needsPreview && !loadError && (
              <div aria-live="polite">
                {!changes
                  ? t("loading")
                  : (["added", "removed", "retained_by_name"] as const).map((key) =>
                      key === "retained_by_name" && !changes[key].length ? null : (
                        <div key={key}>
                          <strong>
                            {t(key === "added" ? "joinGroups" : key === "removed" ? "leaveGroups" : "keepGroups", {
                              count: changes[key].length,
                            })}
                          </strong>
                          {changes[key].length > 0 && (
                            <ul>
                              {changes[key].map((name) => (
                                <li key={name}>{name}</li>
                              ))}
                            </ul>
                          )}
                        </div>
                      ),
                    )}
              </div>
            )}
          </fieldset>
        )}
      </Dialog>
      {guardDialog}
    </>
  );
}

export function RuleGroupDialog({
  teamId,
  departmentsEnabled = false,
  group,
  onClose,
  onSaved,
}: {
  teamId: string;
  departmentsEnabled?: boolean;
  group?: AccessGroup;
  onClose: () => void;
  onSaved: (id: string) => void;
}) {
  const t = useTranslations("localDirectory");
  const [name, setName] = useState(group?.name ?? "");
  const original: RuleConditions = {
    department: group?.membership_rule?.department ?? "",
    title: group?.membership_rule?.title ?? "",
    ...(group?.membership_rule?.department_id
      ? {
          department_id: group.membership_rule.department_id,
          include_descendants: Boolean(group.membership_rule.include_descendants),
        }
      : {}),
  };
  const [conditions, setConditions] = useState<RuleConditions>(original);
  const tree = useDepartments(teamId, departmentsEnabled);
  const [attempt, setAttempt] = useState(0);
  const dirty = name !== (group?.name ?? "") || JSON.stringify(conditions) !== JSON.stringify(original);
  const [preview, setPreview] = useState<RulePreview | null>(null);
  const [previewError, setPreviewError] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const { requestClose, guardDialog } = useDirtyCloseGuard(dirty && !busy, onClose);
  const missing =
    conditions.department_id && tree.directory && !tree.directory.items.some((d) => d.id === conditions.department_id);
  const valid = Boolean(
    (!departmentsEnabled || tree.directory) &&
    !missing &&
    (conditions.title.trim() || conditions.department.trim() || conditions.department_id),
  );
  const canSave = valid && name.trim() && !busy && error !== "stale" && (!departmentsEnabled || preview?.token);
  function change(next: RuleConditions) {
    setPreview(null);
    setConditions(next);
    if (error !== "stale") setError("");
  }
  useEffect(() => {
    let active = true;
    setPreview(null);
    setPreviewError("");
    if (!valid) return;
    const timer = window.setTimeout(() => {
      void previewGroupRule(teamId, departmentsEnabled && group ? { ...conditions, group_id: group.id } : conditions)
        .then((result) => {
          if (active) setPreview(result);
        })
        .catch((err) => {
          const key = directoryError(err);
          if (active) setPreviewError(key === "failed" ? "previewFailed" : key);
        });
    }, 200);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [teamId, conditions, valid, departmentsEnabled, group, attempt]);

  async function save() {
    if (!canSave) return;
    const token = departmentsEnabled ? { preview_token: preview?.token } : {};
    setBusy(true);
    setError("");
    try {
      if (group?.membership_rule) {
        await saveGroupRule(teamId, group.id, { ...conditions, ...token, revision: group.membership_rule.revision });
        onSaved(group.id);
      } else {
        const created = await createAccessGroup({ name: name.trim(), membership_rule: conditions, ...token }, teamId);
        onSaved(created.id);
      }
    } catch (err) {
      if (directoryError(err) === "previewStale") setPreview(null);
      setError(directoryError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Dialog
        title={group ? t("editFor", { name }) : t("createRule")}
        onClose={requestClose}
        busy={busy}
        footer={
          <>
            <Button disabled={busy} onClick={requestClose}>
              {t("cancel")}
            </Button>
            <Button variant="primary" disabled={!canSave} onClick={() => void save()}>
              {t("save")}
            </Button>
          </>
        }
      >
        <fieldset disabled={busy} className="local-directory-fields">
          {!group && (
            <Field id="org-group-name" label={t("name")}>
              <Input maxLength={80} value={name} onChange={(event) => setName(event.target.value)} />
            </Field>
          )}
          <p>{t("conditionsHint")}</p>
          {departmentsEnabled && !tree.directory && !tree.error && <p role="status">{t("loading")}</p>}
          {tree.directory && (
            <>
              <Field id="rule-unit" label={t("department")}>
                <Select
                  value={conditions.department_id ?? ""}
                  onChange={(e) =>
                    change(
                      e.target.value
                        ? {
                            title: conditions.title,
                            department: "",
                            department_id: e.target.value,
                            include_descendants: false,
                          }
                        : { title: conditions.title, department: original.department },
                    )
                  }
                >
                  <option value="">{t("nameOrTitle")}</option>
                  {missing && (
                    <option disabled value={conditions.department_id}>
                      {t("unitMissing")}
                    </option>
                  )}
                  {tree.directory.items.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.path}
                    </option>
                  ))}
                </Select>
              </Field>
              {conditions.department_id && (
                <Checkbox
                  label={t("descendants")}
                  checked={Boolean(conditions.include_descendants)}
                  onCheckedChange={(checked) => change({ ...conditions, include_descendants: checked })}
                />
              )}
            </>
          )}
          <OrganizationFields byName={departmentsEnabled} value={conditions} onChange={change} />
          {valid && (
            <div aria-live="polite">
              {previewError ? (
                <Notice tone="error">
                  {t(previewError)}{" "}
                  <Button
                    onClick={() => {
                      tree.reload();
                      setAttempt((n) => n + 1);
                    }}
                  >
                    {t("reload")}
                  </Button>
                </Notice>
              ) : preview ? (
                <>
                  {departmentsEnabled &&
                    group &&
                    (["added", "removed"] as const).map((kind) => {
                      const list = preview[kind] ?? [];
                      const count = kind === "added" ? preview.added_count : preview.removed_count;
                      return (
                        <div key={kind}>
                          <strong>{t(kind, { count: count ?? 0 })}</strong>
                          {list.length > 0 && (
                            <ul>
                              {list.map((m) => (
                                <li key={m.user_id}>{[m.display_name, m.email].filter(Boolean).join(" · ")}</li>
                              ))}
                            </ul>
                          )}
                          {count && count > list.length ? <p>{t("firstMatches", { count: list.length })}</p> : null}
                        </div>
                      );
                    })}
                  <strong>{t("preview", { count: preview.total })}</strong>
                  <ul>
                    {preview.items.map((m) => (
                      <li key={m.user_id}>{m.display_name ? `${m.display_name} · ${m.email}` : m.email}</li>
                    ))}
                  </ul>
                  {preview.total > preview.items.length && <p>{t("firstMatches", { count: preview.items.length })}</p>}
                </>
              ) : (
                t("loading")
              )}
            </div>
          )}
        </fieldset>
        {(error || tree.error) && (
          <Notice tone="error">
            {t(error || tree.error)}
            {(tree.error || error === "previewStale" || error === "unitMissing") && (
              <Button
                onClick={() => {
                  setError("");
                  tree.reload();
                  setAttempt((n) => n + 1);
                }}
              >
                {t("reload")}
              </Button>
            )}
          </Notice>
        )}
      </Dialog>
      {guardDialog}
    </>
  );
}

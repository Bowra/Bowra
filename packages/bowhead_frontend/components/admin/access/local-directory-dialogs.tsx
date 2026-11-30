"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Notice } from "@/components/ui/notice";
import { GrantTarget, teamMemberOptions } from "./resource-grant-form";
import {
  AdminAccessError,
  createAccessGroup,
  fetchOrganizationProfile,
  previewGroupRule,
  saveGroupRule,
  saveOrganizationProfile,
  type AccessGroup,
  type OrganizationProfile,
  type RuleConditions,
  type RulePreview,
} from "@/lib/admin-access-api";

function errorKey(error: unknown) {
  if (error instanceof AdminAccessError) {
    switch (error.code) {
      case "stale_revision":
        return "stale";
      case "manager_cycle":
        return "cycle";
      case "manager_not_in_team":
        return "managerMissing";
      case "member_not_found":
        return "memberMissing";
      case "empty_rule":
        return "conditionsHint";
    }
    if (error.status === 409) return "duplicate";
  }
  return "failed";
}

function OrganizationFields({ value, onChange }: { value: RuleConditions; onChange: (value: RuleConditions) => void }) {
  const t = useTranslations("localDirectory");
  return (
    <>
      {(["department", "title"] as const).map((key) => (
        <Field key={key} id={`org-${key}`} label={t(key)}>
          <input
            id={`org-${key}`}
            className="ui-input"
            maxLength={200}
            value={value[key]}
            onChange={(event) => onChange({ ...value, [key]: event.target.value })}
          />
        </Field>
      ))}
    </>
  );
}

export function OrganizationProfileDialog({
  teamId,
  memberId,
  name,
  onClose,
}: {
  teamId: string;
  memberId: string;
  name: string;
  onClose: () => void;
}) {
  const t = useTranslations("localDirectory");
  const [profile, setProfile] = useState<OrganizationProfile | null>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    setProfile(null);
    setError("");
    void fetchOrganizationProfile(teamId, memberId)
      .then((value) => {
        if (active) setProfile(value);
      })
      .catch((err) => {
        if (active) setError(errorKey(err));
      });
    return () => {
      active = false;
    };
  }, [teamId, memberId, attempt]);

  async function save() {
    if (!profile || busy) return;
    setBusy(true);
    setError("");
    try {
      const { department, title, manager_id, revision } = profile;
      await saveOrganizationProfile(teamId, memberId, { department, title, manager_id, revision });
      onClose();
    } catch (err) {
      setError(errorKey(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      title={t("profileFor", { name })}
      onClose={onClose}
      busy={busy}
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>
            {t("cancel")}
          </Button>
          <Button variant="primary" disabled={!profile || busy || error === "stale"} onClick={() => void save()}>
            {t("save")}
          </Button>
        </>
      }
    >
      {error && (
        <Notice tone="error">
          {t(error)} <Button onClick={() => setAttempt((n) => n + 1)}>{t("reload")}</Button>
        </Notice>
      )}
      {!profile && !error && <p role="status">{t("loading")}</p>}
      {profile && (
        <fieldset disabled={busy} className="local-directory-fields">
          <p>{t("profileHint")}</p>
          <OrganizationFields value={profile} onChange={(values) => setProfile({ ...profile, ...values })} />
          <GrantTarget
            label={t("manager")}
            searchLabel={t("findMember")}
            load={teamMemberOptions}
            value={
              profile.manager_id ? { id: profile.manager_id, label: profile.manager_label || profile.manager_id } : null
            }
            onChange={(option) =>
              setProfile({ ...profile, manager_id: option?.id || null, manager_label: option?.label || null })
            }
          />
        </fieldset>
      )}
    </Dialog>
  );
}

export function RuleGroupDialog({
  teamId,
  group,
  onClose,
  onSaved,
}: {
  teamId: string;
  group?: AccessGroup;
  onClose: () => void;
  onSaved: (id: string) => void;
}) {
  const t = useTranslations("localDirectory");
  const [name, setName] = useState(group?.name ?? "");
  const [conditions, setConditions] = useState<RuleConditions>({
    department: group?.membership_rule?.department ?? "",
    title: group?.membership_rule?.title ?? "",
  });
  const [preview, setPreview] = useState<RulePreview | null>(null);
  const [previewFailed, setPreviewFailed] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const valid = Boolean(conditions.title.trim() || conditions.department.trim());
  useEffect(() => {
    let active = true;
    setPreview(null);
    setPreviewFailed(false);
    if (!valid) return;
    const timer = window.setTimeout(() => {
      void previewGroupRule(teamId, conditions)
        .then((result) => {
          if (active) setPreview(result);
        })
        .catch(() => {
          if (active) setPreviewFailed(true);
        });
    }, 200);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [teamId, conditions, valid]);

  async function save() {
    if (!valid || !name.trim() || busy) return;
    setBusy(true);
    setError("");
    try {
      if (group?.membership_rule) {
        await saveGroupRule(teamId, group.id, { ...conditions, revision: group.membership_rule.revision });
        onSaved(group.id);
      } else {
        const created = await createAccessGroup({ name: name.trim(), membership_rule: conditions }, teamId);
        onSaved(created.id);
      }
    } catch (err) {
      setError(errorKey(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      title={group ? t("editFor", { name }) : t("createRule")}
      onClose={onClose}
      busy={busy}
      footer={
        <>
          <Button disabled={busy} onClick={onClose}>
            {t("cancel")}
          </Button>
          <Button
            variant="primary"
            disabled={!valid || !name.trim() || busy || error === "stale"}
            onClick={() => void save()}
          >
            {t("save")}
          </Button>
        </>
      }
    >
      <fieldset disabled={busy} className="local-directory-fields">
        {!group && (
          <Field id="org-group-name" label={t("name")}>
            <input
              id="org-group-name"
              className="ui-input"
              maxLength={80}
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </Field>
        )}
        <p>{t("conditionsHint")}</p>
        <OrganizationFields value={conditions} onChange={setConditions} />
        {valid && (
          <div aria-live="polite">
            {previewFailed ? (
              t("previewFailed")
            ) : preview ? (
              <>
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
      {error && <Notice tone="error">{t(error)}</Notice>}
    </Dialog>
  );
}

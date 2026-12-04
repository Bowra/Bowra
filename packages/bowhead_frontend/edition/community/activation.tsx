"use client";

import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { withHttpFailureReason } from "@/lib/user-facing-error";
import {
  AuthError,
  AuthField,
  AuthShell,
  PasswordInput,
  PasswordRules,
  passwordMeetsRules,
} from "@/components/auth-shell";
import { BusyLabel } from "@/components/public-shell";
import { getBootstrapStatus, postAuthJson } from "@/lib/auth-api";
import { PRODUCT_NAME } from "@/lib/product-identity";
import { emailFieldError } from "@/lib/public-form";
import { useAppRouter } from "@/lib/use-app-router";

export default function CommunitySetupPage() {
  const t = useTranslations("community_setup");
  const auth = useTranslations("auth");
  const router = useAppRouter();
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  // Missing or malformed fields are reported under each field (controls decision "Public pages"), not by browser bubbles.
  const [fieldErrors, setFieldErrors] = useState<{
    token?: string;
    teamName?: string;
    email?: string;
    password?: string;
  }>({});
  const refs = {
    token: useRef<HTMLInputElement>(null),
    teamName: useRef<HTMLInputElement>(null),
    email: useRef<HTMLInputElement>(null),
    password: useRef<HTMLInputElement>(null),
  };
  useEffect(() => {
    let active = true;
    void getBootstrapStatus()
      .then((status) => {
        if (!active) return;
        if (!status.required) router.replace("/login/");
        else setReady(true);
      })
      .catch((cause: unknown) => {
        if (active) setError(withHttpFailureReason(t("status_failed"), cause, { read: true }));
      });
    return () => {
      active = false;
    };
  }, [router, t]);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !ready) return;
    const data = new FormData(event.currentTarget);
    const setupToken = String(data.get("setup_token") ?? "").trim();
    const teamName = String(data.get("team_name") ?? "").trim();
    const email = String(data.get("email") ?? "");
    const errors = {
      token: setupToken ? undefined : t("token_required"),
      teamName: teamName ? undefined : auth("field_error.team_name_required"),
      email: emailFieldError(email, auth),
      password: !password
        ? auth("field_error.password_required")
        : passwordMeetsRules(password) ? undefined : auth("field_error.password_rules"),
    };
    setFieldErrors(errors);
    const first = (["token", "teamName", "email", "password"] as const).find((key) => errors[key]);
    if (first) {
      refs[first].current?.focus();
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await postAuthJson("/api/v1/bootstrap/community", {
        setup_token: setupToken,
        team_name: teamName,
        display_name: String(data.get("display_name") ?? "").trim() || undefined,
        email: email.trim().toLowerCase(),
        password,
      });
      router.replace("/login/");
    } catch (cause) {
      const code = cause && typeof cause === "object" && "code" in cause ? String(cause.code) : "";
      setError(withHttpFailureReason(
        t(
          code === "invalid_setup_token"
            ? "invalid_token"
            : code === "setup_unavailable"
              ? "already_initialized"
              : "failed",
        ),
        cause,
      ));
    } finally {
      setBusy(false);
    }
  }
  return (
    <AuthShell title={t("title", { product: PRODUCT_NAME })} subtitle={t("subtitle")}>
      <form className="pub-form" onSubmit={submit} noValidate>
        <p>{t("token_hint")}</p>
        <pre style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
          <code>python -m bowhead_gateway.installation setup-token</code>
        </pre>
        <div className="pub-fields">
          <AuthField label={t("token")} error={fieldErrors.token}>
            {(control) => (
              <input
                {...control}
                ref={refs.token}
                name="setup_token"
                type="password"
                required
                autoComplete="off"
                spellCheck={false}
                disabled={!ready || busy}
                className="pub-input"
              />
            )}
          </AuthField>
          <AuthField label={t("team_name")} error={fieldErrors.teamName}>
            {(control) => (
              <input
                {...control}
                ref={refs.teamName}
                name="team_name"
                required
                maxLength={80}
                disabled={!ready || busy}
                className="pub-input"
              />
            )}
          </AuthField>
          <AuthField label={t("display_name")} aside={auth("field.optional")}>
            {(control) => (
              <input
                {...control}
                name="display_name"
                autoComplete="name"
                disabled={!ready || busy}
                className="pub-input"
              />
            )}
          </AuthField>
          <AuthField label={t("email")} error={fieldErrors.email}>
            {(control) => (
              <input
                {...control}
                ref={refs.email}
                name="email"
                type="email"
                required
                autoComplete="email"
                disabled={!ready || busy}
                className="pub-input"
              />
            )}
          </AuthField>
          <AuthField label={t("password")} rules={<PasswordRules value={password} />} error={fieldErrors.password}>
            {(control) => (
              <PasswordInput
                control={control}
                inputRef={refs.password}
                required
                autoComplete="new-password"
                value={password}
                onChange={setPassword}
                readOnly={!ready || busy}
                showLabel={auth("field.show_password")}
                hideLabel={auth("field.hide_password")}
              />
            )}
          </AuthField>
        </div>
        <AuthError message={error} />
        <button
          type="submit"
          disabled={!ready || busy}
          aria-busy={busy || undefined}
          className="pub-button pub-button--primary"
        >
          <BusyLabel busy={busy} idle={t("submit")} pending={t("submitting")} />
        </button>
      </form>
    </AuthShell>
  );
}

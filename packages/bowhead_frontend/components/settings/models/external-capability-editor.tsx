"use client";

import { ConfigurationFieldHelp } from "@/components/settings/configuration-field-help";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { Table } from "@/components/ui/table";

export interface ExternalCapabilityConfig {
  models: Record<
    string,
    {
      provider?: string;
      real_id?: string;
      capability?: string;
      protocol?: string;
      [key: string]: unknown;
    }
  >;
  active: Record<string, string>;
  [key: string]: unknown;
}

export function ExternalCapabilityEditor({
  kind,
  providers,
  value,
  busy,
  onChange,
}: {
  kind: "image" | "search";
  providers: Record<string, { type?: string; display_name?: string }>;
  value?: ExternalCapabilityConfig;
  busy: boolean;
  onChange: (value: ExternalCapabilityConfig) => void;
}) {
  const t = useTranslations("settings.models");
  const config = value || { models: {}, active: {} };
  const fieldPrefix = `team_model_config.${kind === "image" ? "media" : "search"}.models.*`;
  const capability = kind === "image" ? "image_gen" : "web_search";
  const protocols =
    kind === "image"
      ? ["dashscope_async", "ark_sync"]
      : ["dashscope_compat", "dashscope_native"];
  const compatibleProviders = Object.entries(providers).filter(
    ([, provider]) => provider.type === "openai_compatible",
  );
  const update = (name: string, patch: Record<string, string>) =>
    onChange({
      ...config,
      models: {
        ...config.models,
        [name]: { ...config.models[name], ...patch },
      },
    });
  return (
    <section className="block">
      <h2 className="block-title">{t("sections.external_models")}</h2>
      <p className="block-desc">{t("sections.external_models_body")}</p>
      {/* One table, headers once (config-form R1); each row's controls are named with the header and the row number. */}
      {Object.keys(config.models).length ? (
        <div className="external-capability-model external-capability-table">
          <Table label={t("sections.external_models")} frame={false}>
            <thead>
              <tr>
                <th scope="col"><span className="configuration-field-label">{t("sections.external_connection")}<ConfigurationFieldHelp field={`${fieldPrefix}.provider`} label={t("sections.external_connection")} /></span></th>
                <th scope="col"><span className="configuration-field-label">{t("sections.external_model_id")}<ConfigurationFieldHelp field={`${fieldPrefix}.real_id`} label={t("sections.external_model_id")} /></span></th>
                <th scope="col"><span className="configuration-field-label">{t("sections.external_protocol")}<ConfigurationFieldHelp field={`${fieldPrefix}.protocol`} label={t("sections.external_protocol")} /></span></th>
                <th scope="col" className="ui-table-actions"><span className="sr-only">{t("sections.remove_external_model")}</span></th>
              </tr>
            </thead>
            <tbody>
              {Object.entries(config.models).map(([name, model], index) => (
                <tr key={name}>
                  <td>
                    <Select
                      id={`external-provider-${name}`}
                      aria-label={`${t("sections.external_connection")} ${index + 1}`}
                      value={model.provider || ""}
                      disabled={busy}
                      onValueChange={(provider) => update(name, { provider })}
                      options={[
                        { value: "", label: t("sections.select_connection") },
                        ...compatibleProviders.map(([key, provider]) => ({ value: key, label: provider.display_name || key })),
                      ]}
                    />
                  </td>
                  <td>
                    <Input
                      id={`external-model-${name}`}
                      mono
                      aria-label={`${t("sections.external_model_id")} ${index + 1}`}
                      placeholder={t("sections.external_model_id")}
                      value={model.real_id || ""}
                      disabled={busy}
                      onValueChange={(realId) => update(name, { real_id: realId })}
                    />
                  </td>
                  <td>
                    <Select
                      id={`external-protocol-${name}`}
                      aria-label={`${t("sections.external_protocol")} ${index + 1}`}
                      value={model.protocol || protocols[0]}
                      disabled={busy}
                      onValueChange={(protocol) => update(name, { protocol })}
                      options={protocols.map((protocol) => ({ value: protocol, label: t(`sections.protocol_${protocol}`) }))}
                    />
                  </td>
                  <td className="ui-table-actions">
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label={`${t("sections.remove_external_model")} ${model.real_id || index + 1}`}
                      disabled={busy}
                      onClick={() => {
                        const models = { ...config.models };
                        delete models[name];
                        const active = { ...config.active };
                        if (active[capability] === name) delete active[capability];
                        onChange({ ...config, models, active });
                      }}
                    >
                      {t("common.remove")}
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
        </div>
      ) : null}
      <button
        type="button"
        className="btn sec sm"
        disabled={busy || compatibleProviders.length === 0}
        onClick={() => {
          let index = 1;
          while (config.models[`${kind}_${index}`]) index += 1;
          onChange({
            ...config,
            models: {
              ...config.models,
              [`${kind}_${index}`]: {
                provider: compatibleProviders[0][0],
                real_id: "",
                capability,
                protocol: protocols[0],
              },
            },
          });
        }}
      >
        {t("sections.add_external_model")}
      </button>
      {compatibleProviders.length === 0 ? (
        <p className="ui-group-footnote">{t("sections.external_needs_connection")}</p>
      ) : null}
    </section>
  );
}

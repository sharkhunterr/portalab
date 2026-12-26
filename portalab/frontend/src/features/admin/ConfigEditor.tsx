import { type ReactNode, useMemo, useRef, useState } from "react";
import { Link } from "react-router";
import { AdminPage, SearchBox } from "../../design-system/admin/AdminKit";
import { Icon } from "../../design-system/components/Icon";
import { looksOf, useLooks } from "../../design-system/visuals/vocabulary";
import { useT } from "../../i18n/hooks/useT";
import { DataRegion } from "../../state/regions";
import { SignInBackgroundPicker, UNSHOWN } from "../appearance/SignInBackgroundPicker";
import { CommunicationPolicy } from "./communication/CommunicationPolicy";
import { EmailSettings } from "./communication/EmailSettings";
import { LiveChannelsSettings } from "./media/LiveChannelsSettings";
import { MetadataCacheSettings } from "./media/MetadataCacheSettings";
import { ProviderSetup } from "./ProviderSetup";
import {
  AREAS,
  type Block,
  type Place,
  placeOf,
  type SettingArea,
  type SettingPage,
  type SettingSection,
  STATE,
} from "./settings/layout";
import { readSettings, SettingCard, useApply } from "./settings/SettingCard";
import { type SettingItem, useSettingText } from "./settings/text";

/**
 * Configuration (spec 020 US5; issue 669 redesign): every setting of the portal, in areas on the side, each
 * area a few titled sections in the order one goes through them. A section shows its everyday settings and
 * says how many advanced ones it also has, one press away: nothing is out of sight. What another page edits
 * better is named there with the way to it. The search looks everywhere, technical keys included; « Changed »
 * lists what is not at its default. Saving validates first (the server checks the value and reports what
 * changes), then applies.
 */
const ADVANCED_KEY = "portalab.admin.settings.advanced";
const CHANGED = "changed";
/** Blocks which draw their own title: their section does not repeat it. */
const TITLED: ReadonlySet<Block> = new Set<Block>(["email", "policy", "cache"]);

function useAdvancedMode(): [boolean, (on: boolean) => void] {
  const [on, setOn] = useState(() => {
    try {
      return window.localStorage.getItem(ADVANCED_KEY) === "1";
    } catch {
      return false;
    }
  });
  return [
    on,
    (next: boolean) => {
      setOn(next);
      try {
        window.localStorage.setItem(ADVANCED_KEY, next ? "1" : "0");
      } catch {
        // storage unavailable: the mode lasts for the page
      }
    },
  ];
}

/** Issue 545: the sign-in page's background — the posters' wall (the default), the neutral one or a visual
 * pack's sign-in background; members owning the perk may choose their own. */
function SignInBackgroundSetting({ item }: { item: SettingItem }) {
  const t = useT();
  const { mutation, message } = useApply(item);
  const vocabulary = useLooks();
  const value = typeof item.value === "string" ? item.value : "posters";
  return (
    <div className="signin-setting">
      <p className="admin-muted">{t("admin:signIn.hint")}</p>
      <SignInBackgroundPicker
        legend={t("admin:signIn.legend")}
        options={looksOf(vocabulary.data, "ambient")
          .filter((key) => !UNSHOWN.has(key))
          .map((key) => ({ key }))}
        value={value}
        busy={mutation.isPending}
        onChoose={(key) => mutation.mutate({ value: key })}
      />
      {message ? (
        <p className={message.ok ? "admin-muted" : "form-error"} role="status">
          {message.text}
        </p>
      ) : null}
    </div>
  );
}

export function ConfigEditor() {
  const t = useT();
  // issue 410: a setting asked in the address (« ?q=admin.updateCheck » from the Version page)
  const [query, setQuery] = useState(() => new URLSearchParams(window.location.search).get("q") ?? "");
  // issue 321: the area asked in the address (« ?area=communication » from Newsletters & e-mail)
  const [tab, setTab] = useState<string>(() => {
    const asked = new URLSearchParams(window.location.search).get("area");
    return AREAS.some(({ key }) => key === asked) ? (asked as string) : "general";
  });
  return (
    <DataRegion<SettingItem[]>
      label={t("admin:config.settings")}
      queryKey={["admin", "config"]}
      queryFn={readSettings}
    >
      {(items) => (
        <SettingsExplorer settings={items} query={query} setQuery={setQuery} tab={tab} setTab={setTab} />
      )}
    </DataRegion>
  );
}

const sectionId = (area: string, section: string) => `settings-${area}-${section}`;

function SettingsExplorer({
  settings,
  query,
  setQuery,
  tab,
  setTab,
}: {
  settings: SettingItem[];
  query: string;
  setQuery: (value: string) => void;
  tab: string;
  setTab: (value: string) => void;
}) {
  const t = useT();
  const text = useSettingText();
  const [advanced, setAdvanced] = useAdvancedMode();
  // the portal's settings: what it only remembers of a member (tours seen…) is not one
  const portal = useMemo(
    () => settings.filter((item) => !STATE.has(item.key) && (!item.scopes || item.scopes.includes("global"))),
    [settings],
  );
  const byKey = useMemo(() => new Map(portal.map((item) => [item.key, item])), [portal]);
  const others = useMemo(() => portal.filter((item) => !placeOf(item.key)), [portal]);
  const changed = portal.filter((item) => item.source !== "default");
  const needle = query.trim().toLowerCase();
  const found = (item: SettingItem) => {
    const place = placeOf(item.key);
    const where = place ? t(`admin:config.section.${place.area.key}.${place.section.key}`) : "";
    return [text.label(item), text.hint(item), item.description, item.key, where]
      .join(" ")
      .toLowerCase()
      .includes(needle);
  };
  const area = AREAS.find(({ key }) => key === tab);
  const list = useRef<HTMLDivElement>(null);
  const open = (next: string) => {
    setQuery("");
    setTab(next);
    // an area opened from far down the former one starts at its title
    if ((list.current?.getBoundingClientRect().top ?? 0) < 0)
      list.current?.scrollIntoView({ block: "start" });
  };
  const jump = (next: string, section: string) => {
    open(next);
    window.requestAnimationFrame(() =>
      document.getElementById(sectionId(next, section))?.scrollIntoView({ block: "start" }),
    );
  };
  return (
    <div className="settings-explorer">
      <nav className="settings-explorer__areas" aria-label={t("admin:config.areas")}>
        <SearchBox label={t("admin:config.search")} value={query} onChange={setQuery} />
        <ul>
          {AREAS.map(({ key, icon, sections }) => {
            const current = !needle && tab === key;
            return (
              <li key={key}>
                <button type="button" aria-pressed={current} onClick={() => open(key)}>
                  <Icon name={icon} size={16} />
                  <span>{t(`admin:config.group.${key}`)}</span>
                </button>
                {current ? (
                  <ul className="settings-explorer__sections">
                    {sections.map((section) => (
                      <li key={section.key}>
                        <button type="button" onClick={() => jump(key, section.key)}>
                          {t(`admin:config.section.${key}.${section.key}`)}
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </li>
            );
          })}
          <li className="settings-explorer__changed">
            <button type="button" aria-pressed={!needle && tab === CHANGED} onClick={() => open(CHANGED)}>
              <Icon name="edit" size={16} />
              <span>{t("admin:config.changedOnly")}</span>
              <span className="settings-explorer__count">{changed.length}</span>
            </button>
          </li>
        </ul>
        <label className="settings-explorer__advanced">
          <input type="checkbox" checked={advanced} onChange={(event) => setAdvanced(event.target.checked)} />
          <span>{t("admin:config.advanced")}</span>
        </label>
      </nav>
      <div className="settings-explorer__list" ref={list}>
        {needle || tab === CHANGED ? (
          <Listed
            title={
              needle
                ? t("admin:config.results", { count: portal.filter(found).length })
                : t("admin:config.changed", { count: changed.length })
            }
            items={needle ? portal.filter(found) : changed}
            advanced={advanced}
            onOpen={jump}
          />
        ) : area ? (
          <>
            <header className="settings-explorer__head">
              <h2>{t(`admin:config.group.${area.key}`)}</h2>
              <p className="admin-muted">{t(`admin:config.groupHint.${area.key}`)}</p>
            </header>
            {area.sections.map((section) => (
              <Section
                key={`${area.key}:${section.key}`}
                area={area}
                section={section}
                byKey={byKey}
                portal={portal}
                advanced={advanced}
              />
            ))}
            {area.key === "general" && others.length ? (
              <SectionFrame
                id={sectionId("general", "other")}
                icon="list"
                title={t("admin:config.section.general.other")}
              >
                <Cards items={others} advanced={advanced} />
              </SectionFrame>
            ) : null}
          </>
        ) : null}
      </div>
    </div>
  );
}

function SectionFrame({
  id,
  icon,
  title,
  actions,
  children,
}: {
  id: string;
  icon: string;
  title: string;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="settings-section" id={id} aria-labelledby={`${id}-title`}>
      <header className="settings-section__head">
        <h3 id={`${id}-title`}>
          <Icon name={icon} size={18} />
          {title}
        </h3>
        {actions}
      </header>
      {children}
    </section>
  );
}

function Cards({ items, advanced }: { items: SettingItem[]; advanced: boolean }) {
  return (
    <ul className="setting-cards">
      {items.map((item) => (
        <SettingCard key={item.key} item={item} advanced={advanced} />
      ))}
    </ul>
  );
}

/** A section: its own block when it has one, its everyday settings, what another page edits, then the
 * advanced ones — counted, one press away. */
function Section({
  area,
  section,
  byKey,
  portal,
  advanced,
}: {
  area: SettingArea;
  section: SettingSection;
  byKey: Map<string, SettingItem>;
  portal: SettingItem[];
  advanced: boolean;
}) {
  const t = useT();
  const id = sectionId(area.key, section.key);
  const pick = (keys: string[] = []) =>
    keys.flatMap((key) => {
      const item = byKey.get(key);
      return item ? [item] : [];
    });
  const everyday = pick(section.keys);
  const more = pick(section.more);
  const block = section.block ? <SectionBlock block={section.block} byKey={byKey} settings={portal} /> : null;
  const pages = section.pages ?? [];
  const elsewhere = pages.flatMap((page) => pick(page.covers).map((item) => ({ page, item })));
  if (
    !everyday.length &&
    !more.length &&
    !elsewhere.length &&
    !(section.covers ?? []).some((k) => byKey.has(k))
  )
    return null; // its module is off, or this portal does not know it
  const body = (
    <>
      {everyday.length || elsewhere.length ? (
        <ul className="setting-cards">
          {everyday.map((item) => (
            <SettingCard key={item.key} item={item} advanced={advanced} />
          ))}
          {elsewhere.map(({ page, item }) => (
            <Elsewhere key={item.key} item={item} page={page} advanced={advanced} />
          ))}
        </ul>
      ) : null}
      {more.length ? <Advanced id={id} items={more} advanced={advanced} /> : null}
    </>
  );
  if (section.block && TITLED.has(section.block))
    return (
      <div className="settings-section" id={id}>
        {block}
        {body}
      </div>
    );
  const links = pages.filter((page) => !page.covers?.length);
  return (
    <SectionFrame
      id={id}
      icon={section.icon}
      title={t(`admin:config.section.${area.key}.${section.key}`)}
      actions={
        links.length ? (
          <span className="settings-section__links">
            {links.map((page) => (
              <PageLink key={page.to} page={page} />
            ))}
          </span>
        ) : undefined
      }
    >
      {section.block === "live" ? null : block}
      {body}
      {section.block === "live" && byKey.get("media.livetv.enabled")?.value === true ? block : null}
    </SectionFrame>
  );
}

function PageLink({ page }: { page: SettingPage }) {
  const t = useT();
  return (
    <Link to={page.to} className="settings-section__link">
      {t(`nav:nav.admin.${page.label}`)}
      <Icon name="chevron-right" size={14} />
    </Link>
  );
}

function SectionBlock({
  block,
  byKey,
  settings,
}: {
  block: Block;
  byKey: Map<string, SettingItem>;
  settings: SettingItem[];
}) {
  const signIn = byKey.get("visuals.signInBackground");
  switch (block) {
    case "signIn":
      return signIn ? <SignInBackgroundSetting item={signIn} /> : null;
    case "provider":
      return <ProviderSetup />; // what the provider asks of the portal: the redirect URI first
    case "live":
      return <LiveChannelsSettings />; // issue 553: the live TV channels members are offered
    case "cache":
      return <MetadataCacheSettings settings={settings} />; // issue 625
    case "email":
      return <EmailSettings />; // issue 319: one form, saved together
    case "policy":
      return <CommunicationPolicy />; // issue 584: what members get by default
  }
}

/** A setting another administration page edits, with its own editor: what it is, and the way there. */
function Elsewhere({ item, page, advanced }: { item: SettingItem; page: SettingPage; advanced: boolean }) {
  const text = useSettingText();
  return (
    <li className="setting-card">
      <div className="setting-card__text">
        <span className="setting-card__label">{text.label(item)}</span>
        {text.hint(item) ? <span className="setting-card__hint">{text.hint(item)}</span> : null}
        {advanced ? <code className="setting-card__key">{item.key}</code> : null}
      </div>
      <div className="setting-card__control">
        <PageLink page={page} />
      </div>
    </li>
  );
}

function Advanced({ id, items, advanced }: { id: string; items: SettingItem[]; advanced: boolean }) {
  const t = useT();
  const [shown, setShown] = useState(false);
  const open = shown || advanced;
  return (
    <div className="settings-more" data-open={open || undefined}>
      {advanced ? null : (
        <button
          type="button"
          className="settings-more__toggle"
          aria-expanded={open}
          aria-controls={`${id}-more`}
          onClick={() => setShown(!shown)}
        >
          <Icon name="chevron-down" size={16} />
          {t("admin:config.more", { count: items.length })}
        </button>
      )}
      <div id={`${id}-more`} hidden={!open}>
        {open ? <Cards items={items} advanced={advanced} /> : null}
      </div>
    </div>
  );
}

/** What the search found, or what was changed: under the section each is in. */
function Listed({
  title,
  items,
  advanced,
  onOpen,
}: {
  title: string;
  items: SettingItem[];
  advanced: boolean;
  onOpen: (area: string, section: string) => void;
}) {
  const t = useT();
  const text = useSettingText();
  const groups = AREAS.flatMap((area) =>
    area.sections.map((section) => ({
      area,
      section,
      items: items
        .map((item) => ({ item, place: placeOf(item.key) }))
        .filter((x): x is { item: SettingItem; place: Place } => x.place?.section === section),
    })),
  ).filter((group) => group.items.length);
  const loose = items.filter((item) => !placeOf(item.key));
  return (
    <>
      <header className="settings-explorer__head">
        <h2 aria-live="polite">{title}</h2>
      </header>
      {groups.map(({ area, section, items: rows }) => (
        <section key={`${area.key}:${section.key}`} className="settings-section">
          <header className="settings-section__head">
            <h3>
              <Icon name={section.icon} size={18} />
              <span className="settings-section__crumb">{t(`admin:config.group.${area.key}`)}</span>
              {t(`admin:config.section.${area.key}.${section.key}`)}
            </h3>
          </header>
          <ul className="setting-cards">
            {rows.map(({ item, place }) =>
              place.page ? (
                <Elsewhere key={item.key} item={item} page={place.page} advanced={advanced} />
              ) : place.block ? (
                <li key={item.key} className="setting-card">
                  <div className="setting-card__text">
                    <span className="setting-card__label">{text.label(item)}</span>
                    {text.hint(item) ? <span className="setting-card__hint">{text.hint(item)}</span> : null}
                    {advanced ? <code className="setting-card__key">{item.key}</code> : null}
                  </div>
                  <div className="setting-card__control">
                    <button
                      type="button"
                      className="settings-section__link"
                      onClick={() => onOpen(area.key, section.key)}
                    >
                      {t("admin:config.openSection")}
                      <Icon name="chevron-right" size={14} />
                    </button>
                  </div>
                </li>
              ) : (
                <SettingCard key={item.key} item={item} advanced={advanced} />
              ),
            )}
          </ul>
        </section>
      ))}
      {loose.length ? <Cards items={loose} advanced={advanced} /> : null}
      {!items.length ? <p className="admin-muted config-empty">{t("admin:config.none")}</p> : null}
    </>
  );
}

/** The routed Configuration page (« System »): every setting — modules, extensions and automations are
 * switched on and off on their own pages. */
export function ConfigurationPage() {
  const t = useT();
  return (
    <AdminPage icon="settings" title={t("admin:config.title")} description={t("admin:config.subtitle")}>
      <ConfigEditor />
    </AdminPage>
  );
}

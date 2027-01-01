import { type FormEvent, useEffect, useId, useState } from "react";
import { useSearchParams } from "react-router";
import { Icon } from "../../../design-system/components/Icon";
import { useNotify } from "../../../design-system/components/Notification";
import { useT } from "../../../i18n/hooks/useT";
import { useLinkActions, useLinks } from "../../media/api";
import { type LibraryAccess, LibraryAccessList, useLibraryAccess } from "../../media/links/LibraryAccess";
import { useServices } from "../../media/links/LinksSettings";
import { useInterestDraft } from "../../onboarding/InterestPicker";
import { INTERESTS, useInterests } from "../../onboarding/interests";
import { type RetroAccount, RetroAccountList, useRetroAccounts } from "../../retro/RetroAccounts";
import { connectorIcon } from "../../services/connectorIcons";
import { MyDevices } from "./devices";
import { Ghosts, Group, Item, Pill, Screen, Section } from "./kit";
import { BottomSheet } from "./ui";
import "./settings.css";
import "./accounts.css";

/**
 * My linked accounts, the app's own screen (issue 633): the accounts linked on the media services in one
 * group — each its service, the account, whether it is verified; a tap opens it on the app's sheet (its code
 * to give, its removal) —, one more linked from a sheet; the libraries' sign-ins and the game libraries'
 * accounts the same way; what the member came for last, as chips. The same actions as the portal's page.
 */

type Link = NonNullable<ReturnType<typeof useLinks>["data"]>[number];

export function AccountsScreen({ scrolled }: { scrolled: boolean }) {
  const t = useT();
  const links = useLinks();
  const services = useServices();
  const { wants } = useInterests();
  const access = useLibraryAccess(wants("book"));
  const retro = useRetroAccounts();
  const [params, setParams] = useSearchParams();
  const [link, setLink] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [library, setLibrary] = useState<string | null>(params.get("reconnect"));
  const [game, setGame] = useState<string | null>(null);
  const items = links.data ?? [];
  const serviceOf = (id: string) => services.data?.find((s) => s.id === id);
  const open = items.find((l) => l.id === link) ?? null;
  const libraries = wants("book") ? (access.data ?? []) : [];
  const games = wants("game") ? (retro.data ?? []) : [];
  const shownLibrary = libraries.find((a) => a.service_id === library) ?? null;
  const shownGame = games.find((a) => a.service_id === game) ?? null;
  const closeLibrary = () => {
    setLibrary(null);
    if (params.has("reconnect")) {
      params.delete("reconnect");
      setParams(params, { replace: true });
    }
  };
  return (
    <Screen
      title={t("account:settings.page.accounts")}
      scrolled={scrolled}
      back="/app/me/settings"
      className="mc-acc"
    >
      <p className="mc-acc__lead">{t("media:links.intro")}</p>
      <Section title={t("account:media.linked")}>
        {links.isPending ? <Ghosts count={3} /> : null}
        <Group>
          {items.map((item) => {
            const known = serviceOf(item.service_id);
            return (
              <Item
                key={item.id}
                icon={connectorIcon(known?.connector)}
                title={known?.name ?? t("account:media.service")}
                subtitle={t("account:media.as", { account: item.username ?? item.external_user_id })}
                meta={
                  <Pill tone={item.verified ? "success" : "warning"}>
                    {item.verified ? t("media:links.verified") : t("media:center.accounts.waiting")}
                  </Pill>
                }
                onClick={() => setLink(item.id)}
              />
            );
          })}
          {links.data && items.length === 0 ? (
            <Item icon="link" tone="muted" title={t("media:links.empty")} />
          ) : null}
          <Item icon="plus" title={t("account:media.add")} onClick={() => setAdding(true)} />
        </Group>
      </Section>
      {libraries.length ? (
        <Section title={t("media:access.title")}>
          <Group>
            {libraries.map((item) => (
              <LibraryItem key={item.service_id} access={item} onOpen={() => setLibrary(item.service_id)} />
            ))}
          </Group>
        </Section>
      ) : null}
      {games.length ? (
        <Section title={t("retro:account.title")}>
          <Group>
            {games.map((item) => (
              <GameItem key={item.service_id} account={item} onOpen={() => setGame(item.service_id)} />
            ))}
          </Group>
        </Section>
      ) : null}
      <MyDevices />
      <Interests />
      {open ? (
        <LinkSheet
          link={open}
          name={serviceOf(open.service_id)?.name ?? t("account:media.service")}
          icon={connectorIcon(serviceOf(open.service_id)?.connector)}
          onClose={() => setLink(null)}
        />
      ) : null}
      {adding ? <AddSheet onClose={() => setAdding(false)} /> : null}
      {shownLibrary ? (
        <BottomSheet
          label={shownLibrary.service_name ?? "Grimmory"}
          title={shownLibrary.service_name ?? "Grimmory"}
          onClose={closeLibrary}
        >
          <p className="mc-muted mc-acc__hint">{t("media:access.hint")}</p>
          <div className="mc-portal__page mc-acc__portal">
            <LibraryAccessList only={[shownLibrary.service_id]} />
          </div>
        </BottomSheet>
      ) : null}
      {shownGame ? (
        <BottomSheet
          label={shownGame.service_name ?? "RomM"}
          title={shownGame.service_name ?? "RomM"}
          onClose={() => setGame(null)}
        >
          <p className="mc-muted mc-acc__hint">{t("retro:account.hint")}</p>
          <div className="mc-portal__page mc-acc__portal">
            <RetroAccountList only={[shownGame.service_id]} />
          </div>
        </BottomSheet>
      ) : null}
    </Screen>
  );
}

function LibraryItem({ access, onOpen }: { access: LibraryAccess; onOpen: () => void }) {
  const t = useT();
  const linked = access.state === "linked" || access.service_account;
  return (
    <Item
      icon="book"
      title={access.service_name ?? "Grimmory"}
      subtitle={
        access.service_account
          ? t("media:access.serviceAccount")
          : access.state === "linked"
            ? t("media:access.linked", { username: access.username ?? "?" })
            : access.required
              ? t("media:access.required")
              : t("media:access.none")
      }
      meta={
        <Pill tone={linked ? "success" : access.state === "expired" ? "critical" : "warning"}>
          {t(`media:access.state.${access.service_account ? "linked" : access.state}`)}
        </Pill>
      }
      onClick={onOpen}
    />
  );
}

function GameItem({ account, onOpen }: { account: RetroAccount; onOpen: () => void }) {
  const t = useT();
  const pending = account.state === "pending";
  return (
    <Item
      icon="joystick"
      title={account.service_name ?? "RomM"}
      subtitle={
        account.state === "linked"
          ? t("retro:account.linked", { username: account.username ?? "?" })
          : account.state === "expired"
            ? t("retro:account.expired")
            : pending
              ? t("retro:account.pending")
              : t("retro:account.none")
      }
      meta={
        <Pill tone={account.state === "linked" ? "success" : pending ? "warning" : undefined}>
          {t(`retro:account.state.${account.state}`)}
        </Pill>
      }
      onClick={onOpen}
    />
  );
}

/** A linked account on the sheet: whether it is verified, its code to give if it waits for one, its removal. */
function LinkSheet({
  link,
  name,
  icon,
  onClose,
}: {
  link: Link;
  name: string;
  icon: string;
  onClose: () => void;
}) {
  const t = useT();
  const id = useId();
  const notify = useNotify();
  const { verify, remove } = useLinkActions();
  const [proof, setProof] = useState("");
  const [sure, setSure] = useState(false);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!proof.trim()) return;
    verify.mutate(
      { id: link.id, proof: proof.trim() },
      { onError: () => notify({ severity: "critical", title: t("media:center.accounts.verifyFailed") }) },
    );
  };
  const drop = () =>
    remove.mutate(link.id, {
      onSuccess: () => {
        notify({ severity: "success", title: t("media:center.accounts.removed", { service: name }) });
        onClose();
      },
    });
  return (
    <BottomSheet label={name} title={name} onClose={onClose}>
      <div className="mc-acc__sheet">
        <div className="mc-acc__who">
          <span className="mc-setting__icon" aria-hidden="true">
            <Icon name={icon} size={20} />
          </span>
          <span>
            <strong>{link.username ?? link.external_user_id}</strong>
            <small className="mc-muted">{t("media:links.account")}</small>
          </span>
          <Pill tone={link.verified ? "success" : "warning"}>
            {link.verified ? t("media:links.verified") : t("media:links.unverified")}
          </Pill>
        </div>
        {link.verified ? (
          <p className="mc-muted">{t("media:center.accounts.verifiedHint")}</p>
        ) : link.confirmation === "proof" ? (
          <form className="mc-acc__form" onSubmit={submit}>
            <label className="mc-field" htmlFor={`${id}-proof`}>
              <span>{t("media:links.proof")}</span>
              <input
                id={`${id}-proof`}
                value={proof}
                autoComplete="one-time-code"
                maxLength={64}
                onChange={(event) => setProof(event.target.value)}
              />
            </label>
            <button
              type="submit"
              className="mc-button mc-button--primary mc-button--block"
              disabled={verify.isPending || !proof.trim()}
            >
              <Icon name="check" size={16} />
              {t("media:links.verify")}
            </button>
          </form>
        ) : (
          <p className="mc-muted">
            {t(link.confirmation === "sign_in" ? "media:links.confirmSignIn" : "media:links.confirmAdmin")}
          </p>
        )}
        {sure ? (
          <div className="mc-acc__confirm">
            <p>{t("media:center.accounts.removeAsk")}</p>
            <div>
              <button type="button" className="mc-button mc-button--ghost" onClick={() => setSure(false)}>
                {t("household:editor.cancel")}
              </button>
              <button
                type="button"
                className="mc-button mc-acc__remove"
                disabled={remove.isPending}
                onClick={drop}
              >
                <Icon name="trash" size={16} />
                {t("media:center.accounts.remove")}
              </button>
            </div>
          </div>
        ) : (
          <button
            type="button"
            className="mc-button mc-button--ghost mc-button--block mc-acc__remove-ask"
            onClick={() => setSure(true)}
          >
            <Icon name="trash" size={16} />
            {t("media:center.accounts.remove")}
          </button>
        )}
      </div>
    </BottomSheet>
  );
}

/** One more account linked: the service, the account on it. */
function AddSheet({ onClose }: { onClose: () => void }) {
  const t = useT();
  const id = useId();
  const notify = useNotify();
  const services = useServices();
  const { add } = useLinkActions();
  const [service, setService] = useState("");
  const [account, setAccount] = useState("");
  const listed = Boolean(services.data?.length);
  useEffect(() => {
    if (!service && services.data?.length === 1) setService(services.data[0]?.id ?? "");
  }, [service, services.data]);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!service.trim() || !account.trim()) return;
    add.mutate(
      { service_id: service.trim(), external_user_id: account.trim() },
      {
        onSuccess: () => {
          notify({ severity: "success", title: t("media:center.accounts.added") });
          onClose();
        },
        onError: () => notify({ severity: "critical", title: t("media:center.accounts.addFailed") }),
      },
    );
  };
  return (
    <BottomSheet label={t("account:media.add")} title={t("account:media.add")} onClose={onClose}>
      <form className="mc-acc__form" onSubmit={submit}>
        <p className="mc-muted">{t("account:media.addHint")}</p>
        <div className="mc-field">
          <label htmlFor={`${id}-service`}>{t("media:links.service")}</label>
          {listed ? (
            <select
              id={`${id}-service`}
              value={service}
              required
              onChange={(event) => setService(event.target.value)}
            >
              <option value="">{t("account:media.choose")}</option>
              {services.data?.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          ) : (
            <input
              id={`${id}-service`}
              value={service}
              required
              maxLength={128}
              onChange={(event) => setService(event.target.value)}
            />
          )}
        </div>
        <label className="mc-field" htmlFor={`${id}-account`}>
          <span>{t("media:links.account")}</span>
          <input
            id={`${id}-account`}
            value={account}
            required
            maxLength={256}
            autoComplete="username"
            onChange={(event) => setAccount(event.target.value)}
          />
        </label>
        <button
          type="submit"
          className="mc-button mc-button--primary mc-button--block"
          disabled={add.isPending || !service.trim() || !account.trim()}
        >
          <Icon name="link" size={16} />
          {t("media:links.add")}
        </button>
      </form>
    </BottomSheet>
  );
}

/** What the member came for, as the app's chips: each change kept at once; the last one stays. */
function Interests() {
  const t = useT();
  const draft = useInterestDraft();
  return (
    <Section title={t("onboarding:interests.title")} className="mc-acc__interests">
      <fieldset className="mc-chips" data-wrap>
        <legend className="mc-sr">{t("onboarding:interests.title")}</legend>
        {INTERESTS.map((interest) => {
          const on = draft.chosen.includes(interest.key);
          const last = on && draft.chosen.length === 1;
          return (
            <button
              key={interest.key}
              type="button"
              className="mc-chip"
              aria-pressed={on}
              disabled={last}
              onClick={() => draft.keep(draft.toggle(interest.key))}
            >
              <Icon name={on ? "check" : interest.icon} size={16} />
              {t(`onboarding:interests.${interest.key}`)}
            </button>
          );
        })}
      </fieldset>
      <p className="mc-muted mc-acc__hint">{t("onboarding:interests.hint")}</p>
    </Section>
  );
}

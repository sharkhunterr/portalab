import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router";
import { api } from "../../api/client";
import { Icon } from "../../design-system/components/Icon";
import { useSiteLook } from "../../design-system/site/SiteLook";
import { useFormat } from "../../i18n/format/useFormat";
import { useT } from "../../i18n/hooks/useT";
import { rememberSignInBackground, useSignInChoices } from "../auth/SignInBackdrop";
import { InShop } from "./InShop";
import { SignInBackgroundPicker } from "./SignInBackgroundPicker";

const SETTING = "visuals.signInBackground";

/**
 * Issue 545: a member's own sign-in background — once they own the perk (sold in the shop, from a level),
 * among the animated backgrounds they own; shown on the sign-in page of the devices they sign in on.
 */
export function SignInBackgroundSection() {
  const t = useT();
  const format = useFormat();
  const look = useSiteLook();
  const client = useQueryClient();
  const choices = useSignInChoices();
  const save = useMutation({
    mutationFn: async (value: string | null) => {
      await api.PUT("/api/v1/me/preferences", { body: { [SETTING]: value } as never });
      return value;
    },
    onSuccess: (value, _vars) => {
      const portal = choices.data?.portal ?? null;
      rememberSignInBackground(value && value !== portal ? value : null);
      void client.invalidateQueries({ queryKey: ["visuals", "sign-in-backgrounds"] });
    },
  });
  const data = choices.data;
  if (!data) return null;
  const own = data.current !== data.portal;
  const perk = data.perk;
  return (
    <section className="looks appearance-card" aria-labelledby="sign-in-background">
      <h3 id="sign-in-background">{t("account:signInBackground.title")}</h3>
      <p className="ds-page-header__context">{t("account:signInBackground.hint")}</p>
      {data.unlocked ? (
        <>
          <SignInBackgroundPicker
            legend={t("account:signInBackground.legend")}
            options={data.looks}
            value={data.current}
            busy={save.isPending}
            onChoose={(key) => save.mutate(key)}
            extra={{
              key: "portal",
              label: t("account:signInBackground.portal"),
              selected: !own,
              onChoose: () => save.mutate(null),
            }}
          />
          <InShop count={data.in_shop ?? 0} type="ambient" />
        </>
      ) : (
        <p className="in-shop">
          <Icon name="lock" size={16} />
          <span>
            {perk
              ? t("account:signInBackground.perk", {
                  price: `${format.number(perk.price ?? 0)} ${look.currencyShort ?? ""}`.trim(),
                  level: perk.level ?? 0,
                })
              : t("account:signInBackground.perkUnsold")}
          </span>
          {perk ? (
            <Link to="/marketplace?type=login_backdrop">
              {t("notifications:looks.toShop")}
              <Icon name="chevron-right" size={14} />
            </Link>
          ) : null}
        </p>
      )}
    </section>
  );
}

import { useMemo, useState } from "react";
import { useNavigate } from "react-router";
import { Button } from "../../../design-system/components/Button";
import { CheckboxField, SelectField, TextField } from "../../../design-system/components/Field";
import { Icon } from "../../../design-system/components/Icon";
import { PageHeader } from "../../../design-system/components/PageHeader";
import { useFormat } from "../../../i18n/format/useFormat";
import { useT } from "../../../i18n/hooks/useT";
import { useLocaleContext } from "../../../i18n/provider/I18nProvider";
import {
  type PartyFilters,
  type PartyKind,
  problemOf,
  useCreateParty,
  useFacets,
  useInvitable,
  usePreview,
} from "./api";
import { local, majorities, PRESET_ICONS, PRESETS, type Preset, presetFilters, tonight } from "./presets";
import "./watchparty.css";

const STEPS = ["what", "who", "when"] as const;
type Step = (typeof STEPS)[number];
const DECKS = [10, 20, 30, 50, 100];
const RATINGS = [5, 6, 7, 8];
const RUNTIMES = [90, 120, 150];
const SEASONS = [1, 2, 3];
const AGES = [0, 6, 10, 12, 14, 16];
const POOL_MIN = 5;

/** A genre chip goes round: not asked → wanted → kept out → not asked. */
function nextGenre(filters: PartyFilters, key: string): PartyFilters {
  const wanted = filters.genres ?? [];
  const out = filters.without_genres ?? [];
  if (wanted.includes(key)) {
    return { ...filters, genres: wanted.filter((g) => g !== key), without_genres: [...out, key] };
  }
  if (out.includes(key)) return { ...filters, without_genres: out.filter((g) => g !== key) };
  return { ...filters, genres: [...wanted, key] };
}

function toggled(list: string[] | undefined, value: string): string[] {
  const current = list ?? [];
  return current.includes(value) ? current.filter((v) => v !== value) : [...current, value];
}

function numberOr(value: string): number | null {
  return value === "" ? null : Number(value);
}

/**
 * Spec 033 (US1): a party in three screens — what (films or series, a preset, the filters, a live count of the
 * library titles kept), who (members I can see, my household's profiles), when (the screening, the match rule).
 */
export function CreateParty() {
  const t = useT();
  const format = useFormat();
  const { language } = useLocaleContext();
  const navigate = useNavigate();
  const [step, setStep] = useState<Step>("what");
  const [kind, setKind] = useState<PartyKind>("movie");
  const [preset, setPreset] = useState<Preset>("surprise");
  const [filters, setFilters] = useState<PartyFilters>({});
  const [more, setMore] = useState(false);
  const [deck, setDeck] = useState(30);
  const [members, setMembers] = useState<string[]>([]);
  const [profiles, setProfiles] = useState<string[]>([]);
  const [search, setSearch] = useState("");
  const [screening, setScreening] = useState(() => tonight(new Date()));
  const [majority, setMajority] = useState<number | null>(null);
  const facets = useFacets(kind);
  const invitable = useInvitable(search.trim());
  const count = usePreview(kind, filters, members, profiles);
  const create = useCreateParty();
  const regions = useMemo(() => {
    try {
      return new Intl.DisplayNames([language], { type: "region" });
    } catch {
      return null;
    }
  }, [language]);
  const people = 1 + members.length + profiles.length;
  const choices = majorities(people);
  const kept = count.data;
  const tooFew = kept !== undefined && kept < POOL_MIN;
  const at = new Date(screening);
  const soon = Number.isNaN(at.getTime()) || at.getTime() - Date.now() < 15 * 60_000;
  const index = STEPS.indexOf(step);

  const choosePreset = (value: Preset) => {
    setPreset(value);
    setFilters(presetFilters(value, kind, new Date().getFullYear()));
  };
  const chooseKind = (value: PartyKind) => {
    setKind(value);
    setFilters(presetFilters(preset, value, new Date().getFullYear()));
  };
  const start = () =>
    create.mutate(
      {
        kind,
        filters,
        deck_size: deck,
        rule_min: majority !== null && choices.includes(majority) ? majority : null,
        screening_at: at.toISOString(),
        members,
        profiles,
      },
      { onSuccess: (id) => navigate(`/media/watch-parties/${id}`) },
    );
  const problem = problemOf(create.error);
  const quick = [
    { key: "tonight", at: tonight(new Date()) },
    { key: "tomorrow", at: tonight(new Date(Date.now() + 86_400_000)) },
  ];

  return (
    <div className="watchparty-create">
      <PageHeader level={2} title={t("media:watchparty.new.title")} context={t("media:watchparty.pitch")} />
      <ol className="watchparty-steps" aria-label={t("media:watchparty.new.steps")}>
        {STEPS.map((value, n) => (
          <li
            key={value}
            aria-current={value === step ? "step" : undefined}
            data-done={n < index ? "" : undefined}
          >
            <span aria-hidden="true">{n + 1}</span>
            {t(`media:watchparty.step.${value}`)}
          </li>
        ))}
      </ol>

      <p className="watchparty-count" aria-live="polite" data-low={tooFew ? "" : undefined}>
        <Icon name={kind === "series" ? "tv" : "film"} size={18} />
        {kept === undefined
          ? t("media:watchparty.count.loading")
          : t(`media:watchparty.count.${kind}`, { count: kept })}
        {tooFew ? <small>{t("media:watchparty.count.tooFew", { min: POOL_MIN })}</small> : null}
      </p>

      {step === "what" ? (
        <section className="watchparty-step" aria-labelledby="wp-what">
          <h3 id="wp-what" className="visually-hidden">
            {t("media:watchparty.step.what")}
          </h3>
          <fieldset className="watchparty-kinds" aria-label={t("media:watchparty.kind")}>
            {(["movie", "series"] as const).map((value) => (
              <button
                key={value}
                type="button"
                className="watchparty-kind"
                aria-pressed={kind === value}
                onClick={() => chooseKind(value)}
              >
                <Icon name={value === "series" ? "tv" : "film"} size={22} />
                {t(`media:watchparty.kinds.${value}`)}
              </button>
            ))}
          </fieldset>
          <fieldset className="watchparty-presets" aria-label={t("media:watchparty.presets")}>
            {PRESETS.map((value) => (
              <button
                key={value}
                type="button"
                className="watchparty-chip"
                aria-pressed={preset === value}
                onClick={() => choosePreset(value)}
              >
                <Icon name={PRESET_ICONS[value]} size={16} />
                {t(`media:watchparty.preset.${value}`)}
              </button>
            ))}
          </fieldset>
          <button
            type="button"
            className="media-row__more watchparty-more"
            aria-expanded={more}
            onClick={() => setMore(!more)}
          >
            <Icon name="sliders" size={16} />
            {t(more ? "media:watchparty.filters.less" : "media:watchparty.filters.more")}
          </button>
          {more ? (
            <div className="watchparty-filters">
              {facets.data?.genres.length ? (
                <fieldset className="watchparty-chips" aria-label={t("media:watchparty.filters.genres")}>
                  <legend>{t("media:watchparty.filters.genres")}</legend>
                  <small className="media-muted">{t("media:watchparty.filters.genresHint")}</small>
                  {facets.data.genres.slice(0, 24).map((genre) => {
                    const state = filters.genres?.includes(genre.key)
                      ? "in"
                      : filters.without_genres?.includes(genre.key)
                        ? "out"
                        : "any";
                    return (
                      <button
                        key={genre.key}
                        type="button"
                        className="watchparty-chip"
                        data-state={state}
                        aria-label={t(`media:watchparty.filters.genre.${state}`, { genre: genre.label })}
                        onClick={() => setFilters(nextGenre(filters, genre.key))}
                      >
                        {state === "in" ? <Icon name="check" size={14} /> : null}
                        {state === "out" ? <Icon name="close" size={14} /> : null}
                        {genre.label}
                      </button>
                    );
                  })}
                </fieldset>
              ) : null}
              {facets.data?.countries.length ? (
                <fieldset className="watchparty-chips" aria-label={t("media:watchparty.filters.countries")}>
                  <legend>{t("media:watchparty.filters.countries")}</legend>
                  {facets.data.countries.slice(0, 12).map((country) => (
                    <button
                      key={country}
                      type="button"
                      className="watchparty-chip"
                      aria-pressed={filters.countries?.includes(country) ?? false}
                      onClick={() =>
                        setFilters({ ...filters, countries: toggled(filters.countries, country) })
                      }
                    >
                      {regions?.of(country) ?? country}
                    </button>
                  ))}
                </fieldset>
              ) : null}
              {facets.data?.languages.length ? (
                <fieldset className="watchparty-chips" aria-label={t("media:watchparty.filters.languages")}>
                  <legend>{t("media:watchparty.filters.languages")}</legend>
                  {facets.data.languages.slice(0, 10).map((lang) => (
                    <button
                      key={lang.key}
                      type="button"
                      className="watchparty-chip"
                      aria-pressed={filters.languages?.includes(lang.key) ?? false}
                      onClick={() =>
                        setFilters({ ...filters, languages: toggled(filters.languages, lang.key) })
                      }
                    >
                      {lang.label}
                    </button>
                  ))}
                </fieldset>
              ) : null}
              <div className="watchparty-grid">
                <TextField
                  label={t("media:watchparty.filters.yearFrom")}
                  type="number"
                  inputMode="numeric"
                  min={facets.data?.year_min ?? 1900}
                  max={facets.data?.year_max ?? 2100}
                  value={filters.year_from ?? ""}
                  onChange={(e) => setFilters({ ...filters, year_from: numberOr(e.target.value) })}
                />
                <TextField
                  label={t("media:watchparty.filters.yearTo")}
                  type="number"
                  inputMode="numeric"
                  min={facets.data?.year_min ?? 1900}
                  max={facets.data?.year_max ?? 2100}
                  value={filters.year_to ?? ""}
                  onChange={(e) => setFilters({ ...filters, year_to: numberOr(e.target.value) })}
                />
                <SelectField
                  label={t("media:watchparty.filters.rating")}
                  value={filters.min_rating ?? ""}
                  onChange={(e) => setFilters({ ...filters, min_rating: numberOr(e.target.value) })}
                >
                  <option value="">{t("media:watchparty.filters.any")}</option>
                  {RATINGS.map((n) => (
                    <option key={n} value={n}>
                      {t("media:watchparty.filters.ratingAtLeast", { rating: format.number(n) })}
                    </option>
                  ))}
                </SelectField>
                {kind === "movie" ? (
                  <SelectField
                    label={t("media:watchparty.filters.runtime")}
                    value={filters.runtime_max ?? ""}
                    onChange={(e) => setFilters({ ...filters, runtime_max: numberOr(e.target.value) })}
                  >
                    <option value="">{t("media:watchparty.filters.any")}</option>
                    {RUNTIMES.map((n) => (
                      <option key={n} value={n}>
                        {t("media:watchparty.filters.minutesAtMost", { minutes: n })}
                      </option>
                    ))}
                  </SelectField>
                ) : (
                  <SelectField
                    label={t("media:watchparty.filters.seasons")}
                    value={filters.seasons_max ?? ""}
                    onChange={(e) => setFilters({ ...filters, seasons_max: numberOr(e.target.value) })}
                  >
                    <option value="">{t("media:watchparty.filters.any")}</option>
                    {SEASONS.map((n) => (
                      <option key={n} value={n}>
                        {t("media:watchparty.filters.seasonsAtMost", { count: n })}
                      </option>
                    ))}
                  </SelectField>
                )}
                <SelectField
                  label={t("media:watchparty.filters.age")}
                  value={filters.max_age ?? ""}
                  onChange={(e) => setFilters({ ...filters, max_age: numberOr(e.target.value) })}
                >
                  <option value="">{t("media:watchparty.filters.any")}</option>
                  {AGES.map((n) => (
                    <option key={n} value={n}>
                      {n === 0
                        ? t("media:watchparty.filters.allAges")
                        : t("media:watchparty.filters.ageUpTo", { age: n })}
                    </option>
                  ))}
                </SelectField>
                <SelectField
                  label={t("media:watchparty.deckSize")}
                  value={deck}
                  onChange={(e) => setDeck(Number(e.target.value))}
                >
                  {DECKS.map((n) => (
                    <option key={n} value={n}>
                      {t("media:watchparty.cards", { count: n })}
                    </option>
                  ))}
                </SelectField>
              </div>
              <CheckboxField
                label={t("media:watchparty.filters.includeSeen")}
                hint={t("media:watchparty.filters.includeSeenHint")}
                checked={filters.include_seen ?? false}
                onChange={(e) => setFilters({ ...filters, include_seen: e.target.checked })}
              />
            </div>
          ) : null}
        </section>
      ) : null}

      {step === "who" ? (
        <section className="watchparty-step" aria-labelledby="wp-who">
          <h3 id="wp-who" className="visually-hidden">
            {t("media:watchparty.step.who")}
          </h3>
          {invitable.data?.profiles.length ? (
            <fieldset className="watchparty-people" aria-label={t("media:watchparty.who.household")}>
              <legend>{t("media:watchparty.who.household")}</legend>
              {invitable.data.profiles.map((person) => (
                <button
                  key={person.id}
                  type="button"
                  className="watchparty-person"
                  aria-pressed={profiles.includes(person.id)}
                  onClick={() => setProfiles(toggled(profiles, person.id))}
                >
                  <Icon name={profiles.includes(person.id) ? "check" : "user"} size={18} />
                  {person.display_name}
                </button>
              ))}
            </fieldset>
          ) : null}
          <TextField
            label={t("media:watchparty.who.search")}
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            maxLength={80}
          />
          <fieldset className="watchparty-people" aria-label={t("media:watchparty.who.members")}>
            <legend>{t("media:watchparty.who.members")}</legend>
            {invitable.data?.members.length ? (
              invitable.data.members.map((person) => (
                <button
                  key={person.id}
                  type="button"
                  className="watchparty-person"
                  aria-pressed={members.includes(person.id)}
                  onClick={() => setMembers(toggled(members, person.id))}
                >
                  <Icon name={members.includes(person.id) ? "check" : "user-plus"} size={18} />
                  {person.display_name}
                </button>
              ))
            ) : (
              <p className="media-muted">{t("media:watchparty.who.nobody")}</p>
            )}
          </fieldset>
          <p className="media-muted">{t("media:watchparty.who.count", { count: people })}</p>
        </section>
      ) : null}

      {step === "when" ? (
        <section className="watchparty-step" aria-labelledby="wp-when">
          <h3 id="wp-when" className="visually-hidden">
            {t("media:watchparty.step.when")}
          </h3>
          <fieldset className="watchparty-presets" aria-label={t("media:watchparty.when.quick")}>
            {quick.map((choice) => (
              <button
                key={choice.key}
                type="button"
                className="watchparty-chip"
                aria-pressed={screening === choice.at}
                onClick={() => setScreening(choice.at)}
              >
                <Icon name="calendar" size={16} />
                {t(`media:watchparty.when.${choice.key}`)}
              </button>
            ))}
          </fieldset>
          <TextField
            label={t("media:watchparty.when.screening")}
            hint={t("media:watchparty.when.hint")}
            type="datetime-local"
            value={screening}
            min={local(new Date(Date.now() + 15 * 60_000))}
            onChange={(e) => setScreening(e.target.value)}
            error={soon ? t("media:watchparty.when.tooSoon") : undefined}
          />
          <fieldset className="watchparty-rule" aria-label={t("media:watchparty.rule.label")}>
            <legend>{t("media:watchparty.rule.label")}</legend>
            <label>
              <input
                type="radio"
                name="wp-rule"
                checked={majority === null}
                onChange={() => setMajority(null)}
              />
              {t("media:watchparty.rule.everyone")}
            </label>
            {choices.map((n) => (
              <label key={n}>
                <input type="radio" name="wp-rule" checked={majority === n} onChange={() => setMajority(n)} />
                {t("media:watchparty.rule.atLeast", { count: n, people })}
              </label>
            ))}
          </fieldset>
          <p className="watchparty-summary">
            {t("media:watchparty.when.summary", {
              kind,
              count: Math.min(deck, kept ?? deck),
              people,
              at: Number.isNaN(at.getTime()) ? "" : format.dateTime(at),
            })}
          </p>
        </section>
      ) : null}

      {create.isError ? (
        <p className="ds-field__error" role="alert">
          {problem.code === "watchparty.too_few"
            ? t("media:watchparty.count.tooFew", { min: POOL_MIN })
            : problem.code === "watchparty.screening"
              ? t("media:watchparty.when.tooSoon")
              : t("media:watchparty.error")}
        </p>
      ) : null}

      <div className="watchparty-nav">
        {index > 0 ? (
          <Button variant="secondary" onClick={() => setStep(STEPS[index - 1] as Step)}>
            <Icon name="chevron-left" size={16} />
            {t("media:watchparty.back")}
          </Button>
        ) : (
          <Button variant="secondary" onClick={() => navigate("/media/watch-parties")}>
            {t("media:watchparty.cancel")}
          </Button>
        )}
        {index < STEPS.length - 1 ? (
          <Button onClick={() => setStep(STEPS[index + 1] as Step)} disabled={tooFew}>
            {t("media:watchparty.next")}
            <Icon name="chevron-right" size={16} />
          </Button>
        ) : (
          <Button onClick={start} disabled={tooFew || soon || create.isPending}>
            <Icon name="party" size={16} />
            {t("media:watchparty.start")}
          </Button>
        )}
      </div>
    </div>
  );
}

export default CreateParty;

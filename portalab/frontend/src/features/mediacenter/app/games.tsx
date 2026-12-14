import { lazy, Suspense, useState } from "react";
import { Navigate, Route, Routes, useNavigate, useParams } from "react-router";
import { Icon } from "../../../design-system/components/Icon";
import { useT } from "../../../i18n/hooks/useT";
import { GAME_ICONS, gamesLeft, useBingo, useChallenge, useGamesHub } from "../../games/api";
import { Board } from "../../games/Boards";
import { GamesBase } from "../../games/base";
import { Empty, Ghosts, Group, Item, Screen, Section, Tile, Tiles } from "./kit";
import { useStayInside } from "./stayInside";
import { Chips } from "./ui";
import "../../games/games.css";
import "./games.css";

/**
 * Issue 620: the games in the phone app — today (the Advent calendar in its season, the wheel, the day's title),
 * every game to play, the month's bingo and the week's challenges, playing together (a code to join, the parties
 * running, one to open), the boards. Each game opens inside the app: the portal's own game, under the app's top.
 */
const HERE = "/app/play/games";
const SPECIAL = new Set(["cinemot", "bingo", "challenge"]);

const Today = lazy(() => import("../../games/GamesPage").then((m) => ({ default: m.GamesToday })));
const SoloPage = lazy(() => import("../../games/SoloPage"));
const CinemotPage = lazy(() => import("../../games/CinemotPage"));
const PartyHome = lazy(() => import("../../games/PartyPage").then((m) => ({ default: m.PartyHome })));
const PartyRoom = lazy(() => import("../../games/PartyPage"));
const BingoPage = lazy(() => import("../../games/Bingo").then((m) => ({ default: m.BingoSection })));
const ChallengesPage = lazy(() => import("../../games/GamesPage").then((m) => ({ default: m.Challenges })));

function JoinRow() {
  const t = useT();
  const navigate = useNavigate();
  const [code, setCode] = useState("");
  return (
    <li className="mc-item mc-games__join">
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (code.length >= 4) navigate(`${HERE}/party/${code}?join=1`, { viewTransition: true });
        }}
      >
        <span className="mc-setting__icon" aria-hidden="true">
          <Icon name="key" size={18} />
        </span>
        <label className="mc-sr" htmlFor="mc-games-code">
          {t("gamification:games.party.code")}
        </label>
        <input
          id="mc-games-code"
          value={code}
          maxLength={6}
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          placeholder={t("gamification:games.party.code")}
          onChange={(event) => setCode(event.target.value.replace(/[^a-zA-Z]/g, "").toUpperCase())}
        />
        <button type="submit" className="mc-chip" disabled={code.length < 4}>
          {t("gamification:games.party.join")}
        </button>
      </form>
    </li>
  );
}

function Boards({ keys, party }: { keys: string[]; party: boolean }) {
  const t = useT();
  const options = [...keys, ...(party ? ["party"] : [])].map((key) => ({
    value: key,
    label: key === "party" ? t("gamification:games.party.wins") : t(`gamification:games.game.${key}.name`),
  }));
  const [game, setGame] = useState(options[0]?.value ?? "poster");
  if (!options.length) return null;
  return (
    <Section title={t("gamification:games.boards")} className="mc-games__boards">
      <Chips label={t("gamification:games.boardOf")} options={options} value={game} onChange={setGame} />
      <div className="mc-portal__page mc-games__board">
        <Board key={game} game={game} title={options.find((o) => o.value === game)?.label ?? ""} />
      </div>
    </Section>
  );
}

export function GamesView({ scrolled }: { scrolled: boolean }) {
  const t = useT();
  const navigate = useNavigate();
  const hub = useGamesHub();
  const data = hub.data;
  const keys = (data?.games ?? []).map((game) => game.key);
  const bingo = useBingo(keys.includes("bingo"));
  const challenge = useChallenge(keys.includes("challenge"));
  const go = (path: string) => navigate(`${HERE}${path}`, { viewTransition: true });
  const live = (data?.parties ?? []).filter((p) => p.status === "lobby" || p.status === "playing");
  const cinemot = data?.cinemot;
  const cinemotState = !cinemot
    ? "new"
    : cinemot.status === "playing"
      ? "playing"
      : cinemot.won
        ? "won"
        : "lost";
  const weekItems = challenge.data?.items ?? [];
  const weekDone = weekItems.filter((item) => item.done).length;
  return (
    <Screen title={t("nav:nav.games")} scrolled={scrolled} back="/app/play" className="mc-play mc-games">
      {hub.isPending ? (
        <Ghosts count={4} />
      ) : !data?.enabled ? (
        <Empty page icon="gamepad" title={t("media:center.play.gamesOff")} />
      ) : (
        <>
          <Section title={t("gamification:games.today")} className="mc-games__today">
            <div className="mc-portal__page mc-games__portal">
              <Suspense fallback={null}>
                <Today />
              </Suspense>
            </div>
            {keys.includes("cinemot") ? (
              <button
                type="button"
                className="mc-play__cinemot"
                data-state={cinemotState}
                onClick={() => go("/cinemot")}
              >
                <span className="mc-play__cinemot-icon" aria-hidden="true">
                  <Icon name={cinemotState === "won" ? "check" : "type"} size={26} />
                </span>
                <span>
                  <strong>{t("gamification:games.game.cinemot.name")}</strong>
                  <small>{t(`gamification:games.cinemot.state.${cinemotState}`)}</small>
                </span>
                <Icon name="chevron-right" size={18} />
              </button>
            ) : null}
          </Section>

          <Section title={t("gamification:games.all")}>
            <Tiles label={t("gamification:games.all")}>
              {data.games
                .filter((game) => !SPECIAL.has(game.key))
                .map((game) => {
                  const quota = gamesLeft(game);
                  return (
                    <Tile
                      key={game.key}
                      icon={GAME_ICONS[game.key] ?? "gamepad"}
                      tone="play"
                      label={t(`gamification:games.game.${game.key}.name`)}
                      hint={quota ? t("gamification:games.today.short", quota) : undefined}
                      onClick={() => go(game.solo ? `/play/${game.key}` : `/party?game=${game.key}`)}
                    />
                  );
                })}
            </Tiles>
          </Section>

          {keys.includes("bingo") || keys.includes("challenge") ? (
            <Group title={t("media:center.play.goals")}>
              {keys.includes("challenge") ? (
                <Item
                  icon="target"
                  tone="play"
                  title={t("gamification:games.game.challenge.name")}
                  subtitle={
                    weekItems.length
                      ? t("media:center.play.weekDone", { done: weekDone, total: weekItems.length })
                      : undefined
                  }
                  onClick={() => go("/challenges")}
                />
              ) : null}
              {keys.includes("bingo") ? (
                <Item
                  icon="blocks"
                  tone="play"
                  title={t("gamification:games.game.bingo.name")}
                  subtitle={
                    bingo.data?.cells?.length
                      ? t("media:center.play.bingoDone", {
                          squares: bingo.data.squares,
                          total: bingo.data.cells.length,
                        })
                      : undefined
                  }
                  onClick={() => go("/bingo")}
                />
              ) : null}
            </Group>
          ) : null}

          {data.party ? (
            <Group title={t("gamification:games.party.title")}>
              <JoinRow />
              {live.map((party) => (
                <Item
                  key={party.code}
                  icon={GAME_ICONS[party.game] ?? "users"}
                  title={t(`gamification:games.game.${party.game}.name`)}
                  subtitle={[
                    party.code,
                    t(`gamification:games.party.status.${party.status}`),
                    party.host ? t("gamification:games.party.hosting") : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                  onClick={() => go(`/party/${party.code}`)}
                />
              ))}
              <Item icon="plus" title={t("gamification:games.party.open")} onClick={() => go("/party")} />
            </Group>
          ) : null}

          <Boards keys={keys} party={data.party} />
        </>
      )}
    </Screen>
  );
}

/** A game, inside the app: the portal's game under the app's top, its links kept inside. */
export function GameScreen({ scrolled }: { scrolled: boolean }) {
  const t = useT();
  const stayInside = useStayInside();
  const [head = "", sub = ""] = (useParams()["*"] ?? "").replace(/\/$/, "").split("/");
  const title =
    head === "play" && sub
      ? t(`gamification:games.game.${sub}.name`)
      : head === "cinemot"
        ? t("gamification:games.game.cinemot.name")
        : head === "bingo"
          ? t("gamification:games.game.bingo.name")
          : head === "challenges"
            ? t("gamification:games.game.challenge.name")
            : t("gamification:games.party.title");
  return (
    <Screen title={title} scrolled={scrolled} back={HERE} className="mc-portal mc-game">
      <div className="mc-portal__page" data-game={head === "play" ? sub : head} onClickCapture={stayInside}>
        <GamesBase.Provider value={HERE}>
          <Suspense fallback={<Ghosts count={3} />}>
            <Routes>
              <Route path="play/:game" element={<SoloPage />} />
              <Route path="cinemot" element={<CinemotPage />} />
              <Route path="party" element={<PartyHome />} />
              <Route path="party/:code" element={<PartyRoom />} />
              <Route path="bingo" element={<BingoPage />} />
              <Route path="challenges" element={<ChallengesPage />} />
              <Route path="*" element={<Navigate to={HERE} replace />} />
            </Routes>
          </Suspense>
        </GamesBase.Provider>
      </div>
    </Screen>
  );
}

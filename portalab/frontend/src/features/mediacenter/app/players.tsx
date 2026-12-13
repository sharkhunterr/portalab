import { type CSSProperties, lazy, Suspense, useEffect, useRef, useState } from "react";
import { Route, Routes } from "react-router";
import { Icon } from "../../../design-system/components/Icon";
import { useT } from "../../../i18n/hooks/useT";
import { clock } from "../../media/books/api";
import {
  chapterStep,
  closeBook,
  coverOf,
  currentChapter,
  RATES,
  SKIP_S,
  seekTo,
  setRate,
  setSleep,
  skip,
  toggle,
  useListen,
} from "../../media/listen/store";
import { coverUrl, useRadio } from "../../media/radio/api";
import { closeRadio, playRadio, stopRadio, useRadioPlayback } from "../../media/radio/store";
import { Section } from "./kit";
import { BottomSheet } from "./ui";
import "./player.css";

/**
 * The phone app's players (issue 548): the library's real streams, played in the app.
 * - a film or an episode: the portal's video player (its HLS stream, versions, audio and subtitles, quality,
 *   resume, the next episode, the cast) at ``/app/watch/<id>`` — back returns to the title in the app;
 * - a book (EPUB, PDF, comics) and a library game (its emulator): the portal's reader and game pages at
 *   ``/app/read/<id>`` and ``/app/game/<id>``, entered by a full load (their own content policy) and left
 *   for the title's page in the app;
 * - an audiobook and the radio: the portal's one audio element (listening carries on while browsing, the lock
 *   screen drives it), shown as the app's own bar above the tabs and, opened, a whole-screen player.
 */
const PlayerPage = lazy(() => import("../../media/player/PlayerPage"));
const ReaderPage = lazy(() => import("../../media/reader/ReaderPage"));
const RetroPage = lazy(() => import("../../retro/RetroPage"));
// issue 553: a live TV channel over the whole screen
const LiveWatchPage = lazy(() =>
  import("../../media/live/LivePage").then((m) => ({ default: m.LiveWatchPage })),
);

export const PLAYING = /^\/(app|tv)\/(watch|read|game|live)\/[^/]+\/?$/;

/** A film, a book or a game over the whole screen. */
export function FullPlayer({ watching }: { watching: boolean }) {
  const t = useT();
  const playing = useListen().playing;
  // a film starting: the audiobook or the radio steps aside (as in the portal)
  useEffect(() => {
    if (watching && playing) toggle();
  }, [watching, playing]);
  useEffect(() => {
    if (watching) stopRadio();
  }, [watching]);
  return (
    <Suspense
      fallback={
        <div className="player-page" data-state="loading">
          <div className="player-spinner" role="status" aria-label={t("media:player.loading")} />
        </div>
      }
    >
      <Routes>
        <Route path="watch/:objectId" element={<PlayerPage />} />
        <Route path="read/:objectId" element={<ReaderPage />} />
        <Route path="game/:objectId" element={<RetroPage />} />
        <Route path="live/:channel" element={<LiveWatchPage />} />
      </Routes>
    </Suspense>
  );
}

const SLEEP = [15, 30, 60] as const;

/** What is playing — an audiobook or the radio — as a bar above the tabs; a tap opens the whole player. */
export function NowPlaying() {
  const t = useT();
  const listen = useListen();
  const radio = useRadioPlayback();
  const [open, setOpen] = useState(false);
  const book = Boolean(listen.objectId);
  if (!book && !radio.open) return null;
  if (book) {
    const chapter = currentChapter(listen.position);
    const share = listen.duration ? Math.min(1, listen.position / listen.duration) : 0;
    const cover = coverOf(listen.image);
    return (
      <>
        <section className="mc-now" aria-label={t("media:listen.player")}>
          <span className="mc-now__progress" aria-hidden="true">
            <span style={{ inlineSize: `${share * 100}%` }} />
          </span>
          <button
            type="button"
            className="mc-now__open"
            aria-label={t("media:listen.expand")}
            onClick={() => setOpen(true)}
          >
            <span className="mc-now__cover">
              {cover ? <img src={cover} alt="" /> : <Icon name="headphones" size={20} />}
            </span>
            <span className="mc-now__text">
              <strong>{listen.title || listen.info?.item.title || t("media:listen.loading")}</strong>
              <small>{chapter?.title ?? clock(listen.position)}</small>
            </span>
          </button>
          <button
            type="button"
            className="mc-now__button"
            aria-label={t(listen.playing ? "media:listen.pause" : "media:listen.play")}
            onClick={() => toggle()}
          >
            <Icon name={listen.buffering ? "spinner" : listen.playing ? "pause" : "play"} size={22} />
          </button>
          <button
            type="button"
            className="mc-now__button mc-now__button--quiet"
            aria-label={t("media:center.player.close")}
            onClick={() => closeBook()}
          >
            <Icon name="close" size={18} />
          </button>
        </section>
        {open ? <BookPlayer onClose={() => setOpen(false)} /> : null}
      </>
    );
  }
  return (
    <>
      <RadioBar onOpen={() => setOpen(true)} />
      {open ? <RadioPlayer onClose={() => setOpen(false)} /> : null}
    </>
  );
}

/** An audiobook, the whole player: its cover, where I am, the chapters, the speed, the sleep timer. */
function BookPlayer({ onClose }: { onClose: () => void }) {
  const t = useT();
  const listen = useListen();
  const [dragging, setDragging] = useState<number | null>(null);
  const [listOpen, setListOpen] = useState(false);
  const list = useRef<HTMLOListElement>(null);
  const chapters = listen.info?.item.chapters ?? [];
  const chapter = currentChapter(listen.position);
  useEffect(() => {
    // the list opens on the chapter playing
    if (listOpen)
      list.current?.querySelector<HTMLElement>("[data-current]")?.scrollIntoView?.({ block: "center" });
  }, [listOpen]);
  const cover = coverOf(listen.image);
  const position = dragging ?? listen.position;
  const left = Math.max(0, listen.duration - position);
  return (
    <BottomSheet label={t("media:listen.player")} onClose={onClose}>
      <div
        className="mc-player"
        style={{ "--mc-player-art": cover ? `url("${cover}")` : "none" } as CSSProperties}
      >
        <span className="mc-player__art">
          {cover ? <img src={cover} alt="" /> : <Icon name="headphones" size={64} />}
        </span>
        <h2 className="mc-player__title">{listen.title || listen.info?.item.title}</h2>
        {chapter?.title ? <p className="mc-player__sub">{chapter.title}</p> : null}
        <div className="mc-player__seek">
          <span className="mc-player__track">
            {listen.duration > 0
              ? chapters
                  .slice(1)
                  .map((c) => (
                    <span
                      key={c.index}
                      className="mc-player__mark"
                      aria-hidden="true"
                      style={{ insetInlineStart: `${(c.start_s / listen.duration) * 100}%` }}
                    />
                  ))
              : null}
            <input
              type="range"
              min={0}
              max={Math.max(1, Math.round(listen.duration))}
              step={1}
              value={Math.round(position)}
              aria-label={t("media:center.player.position")}
              aria-valuetext={`${clock(position)} / ${clock(listen.duration)}`}
              onChange={(event) => setDragging(Number(event.target.value))}
              onPointerUp={() => {
                if (dragging !== null) seekTo(dragging);
                setDragging(null);
              }}
              onKeyUp={() => {
                if (dragging !== null) seekTo(dragging);
                setDragging(null);
              }}
              style={
                {
                  "--mc-seek": `${listen.duration ? (position / listen.duration) * 100 : 0}%`,
                } as CSSProperties
              }
            />
          </span>
          <span className="mc-player__times">
            <span>{clock(position)}</span>
            <span>-{clock(left)}</span>
          </span>
        </div>
        <div className="mc-player__controls">
          <button
            type="button"
            className="mc-player__small"
            aria-label={t("media:center.player.previousChapter")}
            onClick={() => chapterStep(-1)}
          >
            <Icon name="skip-back" size={22} />
          </button>
          <button
            type="button"
            className="mc-player__small"
            aria-label={t("media:center.player.back", { seconds: SKIP_S })}
            onClick={() => skip(-SKIP_S)}
          >
            <Icon name="replay" size={24} />
            <span className="mc-player__skip">{SKIP_S}</span>
          </button>
          <button
            type="button"
            className="mc-player__play"
            aria-label={t(listen.playing ? "media:listen.pause" : "media:listen.play")}
            onClick={() => toggle()}
          >
            <Icon name={listen.buffering ? "spinner" : listen.playing ? "pause" : "play"} size={34} />
          </button>
          <button
            type="button"
            className="mc-player__small"
            aria-label={t("media:center.player.forward", { seconds: SKIP_S })}
            onClick={() => skip(SKIP_S)}
          >
            <Icon name="sync" size={24} />
            <span className="mc-player__skip">{SKIP_S}</span>
          </button>
          <button
            type="button"
            className="mc-player__small"
            aria-label={t("media:center.player.nextChapter")}
            onClick={() => chapterStep(1)}
          >
            <Icon name="skip-forward" size={22} />
          </button>
        </div>
        {chapters.length > 1 ? (
          <section className="mc-player__row mc-player__chapters">
            <button
              type="button"
              className="mc-player__chapters-toggle"
              aria-expanded={listOpen}
              onClick={() => setListOpen((open) => !open)}
            >
              <Icon name="chapters" size={18} />
              <span>{t("media:listen.chapters")}</span>
              <small>
                {chapter ? `${chapters.indexOf(chapter) + 1} / ${chapters.length}` : chapters.length}
              </small>
              <Icon name={listOpen ? "chevron-up" : "chevron-down"} size={16} />
            </button>
            {listOpen ? (
              <ol ref={list}>
                {chapters.map((c) => (
                  <li key={c.index} data-current={c === chapter || undefined}>
                    <button
                      type="button"
                      aria-current={c === chapter ? "true" : undefined}
                      onClick={() => {
                        seekTo(c.start_s);
                        setListOpen(false);
                      }}
                    >
                      <span>{c.title}</span>
                      <small>{clock(c.end_s - c.start_s)}</small>
                    </button>
                  </li>
                ))}
              </ol>
            ) : null}
          </section>
        ) : null}
        <fieldset className="mc-player__row">
          <legend>{t("media:center.player.speed")}</legend>
          <div className="mc-chips" data-wrap>
            {RATES.filter((r) => r >= 0.75 && r <= 2).map((rate) => (
              <button
                key={rate}
                type="button"
                className="mc-chip"
                aria-pressed={listen.rate === rate}
                onClick={() => setRate(rate)}
              >
                ×{rate}
              </button>
            ))}
          </div>
        </fieldset>
        <fieldset className="mc-player__row">
          <legend>{t("media:center.player.sleep")}</legend>
          <div className="mc-chips" data-wrap>
            <button
              type="button"
              className="mc-chip"
              aria-pressed={!listen.sleep}
              onClick={() => setSleep(null)}
            >
              {t("media:center.player.sleepOff")}
            </button>
            {SLEEP.map((minutes) => (
              <button
                key={minutes}
                type="button"
                className="mc-chip"
                aria-pressed={Boolean(
                  listen.sleep &&
                    "until" in listen.sleep &&
                    Math.abs(listen.sleep.until - Date.now() - minutes * 60_000) < 60_000,
                )}
                onClick={() => setSleep(minutes)}
              >
                {t("media:center.player.minutes", { count: minutes })}
              </button>
            ))}
            <button
              type="button"
              className="mc-chip"
              aria-pressed={Boolean(listen.sleep && "chapterEnd" in listen.sleep)}
              onClick={() => setSleep("chapter")}
            >
              {t("media:center.player.chapterEnd")}
            </button>
          </div>
        </fieldset>
      </div>
    </BottomSheet>
  );
}

function RadioBar({ onOpen }: { onOpen: () => void }) {
  const t = useT();
  const playback = useRadioPlayback();
  const radio = useRadio().data;
  const track = radio?.current;
  const cover = coverUrl(track);
  return (
    <section className="mc-now" aria-label={t("media:center.player.radio")}>
      <button type="button" className="mc-now__open" aria-label={t("media:listen.expand")} onClick={onOpen}>
        <span className="mc-now__cover">
          {cover ? <img src={cover} alt="" /> : <Icon name="radio" size={20} />}
          {playback.playing ? <span className="mc-now__live" aria-hidden="true" /> : null}
        </span>
        <span className="mc-now__text">
          <strong>{track?.title ?? radio?.station ?? t("media:center.player.radio")}</strong>
          <small>{track?.artist ?? radio?.station ?? ""}</small>
        </span>
      </button>
      <button
        type="button"
        className="mc-now__button"
        aria-label={t(playback.playing ? "media:listen.pause" : "media:listen.play")}
        onClick={() => (playback.playing ? stopRadio() : playRadio(true))}
      >
        <Icon name={playback.loading ? "spinner" : playback.playing ? "pause" : "play"} size={22} />
      </button>
      <button
        type="button"
        className="mc-now__button mc-now__button--quiet"
        aria-label={t("media:center.player.close")}
        onClick={() => closeRadio()}
      >
        <Icon name="close" size={18} />
      </button>
    </section>
  );
}

/** The radio, the whole player: what plays, who asked for it, what comes next. */
function RadioPlayer({ onClose }: { onClose: () => void }) {
  const t = useT();
  const playback = useRadioPlayback();
  const radio = useRadio().data;
  const track = radio?.current;
  const cover = coverUrl(track);
  return (
    <BottomSheet label={t("media:center.player.radio")} onClose={onClose}>
      <div
        className="mc-player"
        style={{ "--mc-player-art": cover ? `url("${cover}")` : "none" } as CSSProperties}
      >
        <span className="mc-player__art">
          {cover ? <img src={cover} alt="" /> : <Icon name="radio" size={64} />}
        </span>
        <p className="mc-player__station">
          <span className="mc-now__live" aria-hidden="true" />
          {radio?.station ?? t("media:center.player.radio")}
          {radio?.host ? ` · ${radio.host}` : ""}
        </p>
        <h2 className="mc-player__title">{track?.title ?? "—"}</h2>
        <p className="mc-player__sub">{[track?.artist, track?.album].filter(Boolean).join(" · ")}</p>
        {track?.requested_by ? (
          <p className="mc-muted">{t("media:center.player.requestedBy", { name: track.requested_by })}</p>
        ) : null}
        <div className="mc-player__controls">
          <button
            type="button"
            className="mc-player__play"
            aria-label={t(playback.playing ? "media:listen.pause" : "media:listen.play")}
            onClick={() => (playback.playing ? stopRadio() : playRadio(true))}
          >
            <Icon name={playback.loading ? "spinner" : playback.playing ? "pause" : "play"} size={34} />
          </button>
        </div>
        {radio?.upcoming?.length ? (
          <section className="mc-player__next" aria-label={t("media:center.player.upNext")}>
            <h3 className="mc-row__title">{t("media:center.player.upNext")}</h3>
            <ol>
              {radio.upcoming.slice(0, 5).map((next) => (
                <li key={`${next.title}-${next.artist ?? ""}-${next.started_at ?? ""}`}>
                  <strong>{next.title}</strong>
                  <small>{next.artist}</small>
                </li>
              ))}
            </ol>
          </section>
        ) : null}
      </div>
    </BottomSheet>
  );
}

/** The radio on air, as a card to tune in (on « today »), when the portal has one. */
export function RadioCard() {
  const t = useT();
  const radio = useRadio().data;
  const playback = useRadioPlayback();
  if (!radio?.available || !radio.on_air) return null;
  const track = radio.current;
  const cover = coverUrl(track);
  return (
    // a row of its own, titled as the others (« Radio en direct »), the station on the card
    <Section title={t("media:center.today.radio")} className="mc-radio-row">
      <button
        type="button"
        className="mc-radio"
        onClick={() => (playback.playing ? stopRadio() : playRadio(true))}
        aria-label={`${t("media:center.player.radio")} — ${playback.playing ? t("media:listen.pause") : t("media:listen.play")}`}
      >
        <span className="mc-radio__cover">
          {cover ? <img src={cover} alt="" /> : <Icon name="radio" size={24} />}
        </span>
        <span className="mc-item__text">
          <small className="mc-radio__live">
            <span className="mc-now__live" aria-hidden="true" />
            {radio.station ?? t("media:center.player.radio")}
          </small>
          <strong className="mc-item__title">{track?.title ?? radio.tagline ?? ""}</strong>
          {track?.artist ? <span className="mc-item__sub">{track.artist}</span> : null}
        </span>
        <span className="mc-radio__play" aria-hidden="true">
          <Icon name={playback.loading ? "spinner" : playback.playing ? "pause" : "play"} size={22} />
        </span>
      </button>
    </Section>
  );
}

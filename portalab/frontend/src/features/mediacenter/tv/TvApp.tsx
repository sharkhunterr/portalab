import { Navigate, Route, Routes, useLocation } from "react-router";
import { FullPlayer, PLAYING } from "../app/players";
import { TvHome } from "./TvHome";
import { TvLibrary } from "./TvLibrary";
import { TvPerson } from "./TvPerson";
import { TvSearch } from "./TvSearch";
import { TvSettings } from "./TvSettings";
import { TvTitle } from "./TvTitle";
import "./tv.css";

/**
 * The TV app (issue 548, 672): a remote's arrows and OK. Its home and sections, a title's page, a person's, the
 * whole library, the search and its own settings, each at its address — so that « back », from a film too,
 * returns to the page left — or a film, a channel, a book, a game over the whole screen.
 */
export default function TvApp() {
  const { pathname } = useLocation();
  if (PLAYING.test(pathname)) return <FullPlayer watching={/^\/tv\/(watch|live)\//.test(pathname)} />;
  return (
    <Routes>
      <Route index element={<TvHome />} />
      <Route path="library" element={<TvLibrary />} />
      <Route path="search" element={<TvSearch />} />
      <Route path="settings" element={<TvSettings />} />
      <Route path="title/:id" element={<TvTitle />} />
      <Route path="person/:name" element={<TvPerson />} />
      <Route path="*" element={<Navigate to="/tv" replace />} />
    </Routes>
  );
}

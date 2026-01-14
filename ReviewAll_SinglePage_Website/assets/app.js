/* ReviewAll - Single Page Movie Reviews
   - Uses TMDB API for movie list + details + trailer
   - Optional: OMDb API for IMDb rating (needs movie title + year)

   NOTE:
   - Google rating isn't available via a simple public API.
   - Showing TMDB rating + IMDb rating is the common safe alternative.
*/

(() => {
  const $ = (sel) => document.querySelector(sel);
  const grid = $("#grid");
  const topGrid = $("#topGrid");
  const statusText = $("#statusText");

  const btnSearch = $("#btnSearch");
  const btnRefresh = $("#btnRefresh");
  const btnLoadMore = $("#btnLoadMore");
  const searchInput = $("#searchInput");
  const sortSelect = $("#sortSelect");
  const categoryBar = $("#categoryBar");

  const btnShowSetup = $("#btnShowSetup");

  const movieModalEl = $("#movieModal");
  const setupModalEl = $("#setupModal");
  const movieModal = new bootstrap.Modal(movieModalEl);
  const setupModal = new bootstrap.Modal(setupModalEl);

  const cfg = (window.REVIEWALL_CONFIG || {});
  const TMDB_KEY = (cfg.TMDB_API_KEY || "").trim();
  const OMDB_KEY = (cfg.OMDB_API_KEY || "").trim();

  // Categories (single page tabs)
  // We use original language filters to approximate industries.
  // NOTE: These are approximations; you can refine with TMDB "with_companies" or keywords if needed.
  const CATEGORIES = [
    { id: "hollywood", label: "Hollywood", region: "US", lang: "en" },
    { id: "bollywood", label: "Bollywood", region: "IN", lang: "hi" },
    { id: "south", label: "South (Tamil/Malayalam)", region: "IN", lang: "ta,ml" },
    { id: "tollywood", label: "Tollywood (Telugu)", region: "IN", lang: "te" },
    { id: "sandalwood", label: "Sandalwood (Kannada)", region: "IN", lang: "kn" },
  ];

  let state = {
    categoryId: "hollywood",
    page: 1,
    mode: "discover", // "discover" or "search"
    query: "",
    sort: "popularity.desc",
    isLoading: false
  };

  // Helpers
  const setStatus = (msg) => { statusText.textContent = msg; };

  function requireKeyGuard(){
    if (!TMDB_KEY || TMDB_KEY.includes("PASTE_")){
      setStatus("Add TMDB API key in assets/config.js, then refresh.");
      setupModal.show();
      return false;
    }
    return true;
  }

  function buildUrl(base, params){
    const u = new URL(base);
    Object.entries(params).forEach(([k,v]) => {
      if (v === undefined || v === null || v === "") return;
      u.searchParams.set(k, v);
    });
    return u.toString();
  }

  function formatYear(dateStr){
    if (!dateStr) return "—";
    return String(dateStr).slice(0,4);
  }

  function posterUrl(path){
    if (!path) return "./assets/placeholder.jpg";
    return `https://image.tmdb.org/t/p/w500${path}`;
  }

  function voteToStars(voteAvg){
    // 0-10 => 0-5 stars
    const s = Math.round((Number(voteAvg || 0) / 2) * 10) / 10;
    return isFinite(s) ? s.toFixed(1) : "—";
  }

  function safeText(s){
    return (s || "").toString();
  }

  function renderCategoryPills(){
    categoryBar.innerHTML = "";
    CATEGORIES.forEach(cat => {
      const div = document.createElement("div");
      div.className = "ra-pill" + (cat.id === state.categoryId ? " active" : "");
      div.textContent = cat.label;
      div.onclick = () => {
        state.categoryId = cat.id;
        state.page = 1;
        state.mode = state.query ? "search" : "discover";
        renderCategoryPills();
        loadInitial();
      };
      categoryBar.appendChild(div);
    });
  }

  function cardTemplate(m){
    const title = safeText(m.title || m.name);
    const year = formatYear(m.release_date || m.first_air_date);
    const tmdb = (m.vote_average != null) ? Number(m.vote_average).toFixed(1) : "—";
    const stars = voteToStars(m.vote_average);

    return `
      <div class="col-6 col-md-4 col-lg-3">
        <div class="ra-movieCard h-100" role="button" data-id="${m.id}">
          <img class="ra-poster" src="${posterUrl(m.poster_path)}" alt="${title}" loading="lazy" />
          <div class="ra-cardBody">
            <h3 class="ra-movieTitle">${title}</h3>
            <div class="ra-movieMeta">${year} • ${m.original_language?.toUpperCase?.() || "—"}</div>
            <div class="ra-badges">
              <div class="ra-badge gold">TMDB ★ ${tmdb}/10</div>
              <div class="ra-badge blue">★ ${stars}/5</div>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  function attachCardClicks(){
    grid.querySelectorAll(".ra-movieCard").forEach(card => {
      card.addEventListener("click", async () => {
        const id = card.getAttribute("data-id");
        if (!id) return;
        await openMovieDetails(id);
      });
    });
    topGrid.querySelectorAll(".ra-movieCard").forEach(card => {
      card.addEventListener("click", async () => {
        const id = card.getAttribute("data-id");
        if (!id) return;
        await openMovieDetails(id);
      });
    });
  }

  async function tmdbFetch(path, params){
    const url = buildUrl(`https://api.themoviedb.org/3${path}`, {
      api_key: TMDB_KEY,
      language: "en-US",
      ...params
    });
    const res = await fetch(url);
    if (!res.ok){
      const txt = await res.text().catch(()=> "");
      throw new Error(`TMDB error ${res.status}: ${txt || res.statusText}`);
    }
    return res.json();
  }

  function getCat(){
    return CATEGORIES.find(c => c.id === state.categoryId) || CATEGORIES[0];
  }

  async function fetchDiscover(page){
    const cat = getCat();

    // For South (ta,ml) we fetch twice and merge small list.
    if (cat.lang.includes(",")){
      const langs = cat.lang.split(",").map(s => s.trim()).filter(Boolean);
      const chunks = await Promise.all(langs.map(l =>
        tmdbFetch("/discover/movie", {
          page,
          region: cat.region,
          with_original_language: l,
          sort_by: state.sort,
          include_adult: false,
          include_video: false
        })
      ));
      // Merge and uniq by id
      const map = new Map();
      chunks.flatMap(c => c.results || []).forEach(m => map.set(m.id, m));
      return { results: Array.from(map.values()), total_pages: Math.max(...chunks.map(c => c.total_pages || 1)) };
    }

    return tmdbFetch("/discover/movie", {
      page,
      region: cat.region,
      with_original_language: cat.lang,
      sort_by: state.sort,
      include_adult: false,
      include_video: false
    });
  }

  async function fetchSearch(page){
    const cat = getCat();

    // Search endpoint doesn't support original language filter directly in the same way,
    // so we filter client-side by original_language.
    const data = await tmdbFetch("/search/movie", {
      page,
      query: state.query,
      include_adult: false,
      region: cat.region
    });

    const allowed = new Set(cat.lang.split(",").map(s => s.trim()).filter(Boolean));
    const filtered = (data.results || []).filter(m => allowed.has(m.original_language));
    return { ...data, results: filtered };
  }

  async function loadInitial(){
    if (!requireKeyGuard()) return;
    state.page = 1;
    grid.innerHTML = "";
    btnLoadMore.disabled = true;

    await loadMore();
    await loadTopRated();
  }

  async function loadMore(){
    if (state.isLoading) return;
    if (!requireKeyGuard()) return;

    try{
      state.isLoading = true;
      setStatus("Loading…");

      const page = state.page;
      const data = (state.mode === "search") ? await fetchSearch(page) : await fetchDiscover(page);
      const list = data.results || [];

      if (!list.length && state.page === 1){
        grid.innerHTML = `<div class="col-12"><div class="ra-muted">No movies found.</div></div>`;
      } else {
        grid.insertAdjacentHTML("beforeend", list.map(cardTemplate).join(""));
        attachCardClicks();
      }

      // Basic pagination handling
      const totalPages = data.total_pages || 1;
      btnLoadMore.disabled = (state.page >= totalPages);
      btnLoadMore.textContent = btnLoadMore.disabled ? "No more results" : "Load More";

      setStatus(`Showing page ${state.page} • ${state.mode === "search" ? "Search" : "Browse"} • ${getCat().label}`);
      state.page += 1;
    } catch(err){
      console.error(err);
      setStatus(err.message || "Failed to load.");
      btnLoadMore.disabled = true;
    } finally{
      state.isLoading = false;
    }
  }

  async function loadTopRated(){
    if (!requireKeyGuard()) return;

    try{
      topGrid.innerHTML = "";
      const cat = getCat();

      // Fetch first page discover and pick top 8 by vote_average
      const data = await fetchDiscover(1);
      const list = (data.results || [])
        .filter(m => (m.vote_count || 0) >= 150) // avoid very low-vote entries
        .sort((a,b) => (b.vote_average||0) - (a.vote_average||0))
        .slice(0, 8);

      if (!list.length){
        topGrid.innerHTML = `<div class="col-12"><div class="ra-muted">No top rated picks available.</div></div>`;
        return;
      }

      topGrid.insertAdjacentHTML("beforeend", list.map(cardTemplate).join(""));
      attachCardClicks();
    } catch(err){
      console.error(err);
      topGrid.innerHTML = `<div class="col-12"><div class="ra-muted">Failed to load top picks.</div></div>`;
    }
  }

  async function fetchOmdbImdbRating(title, year){
    if (!OMDB_KEY) return null;
    const url = buildUrl("https://www.omdbapi.com/", {
      apikey: OMDB_KEY,
      t: title,
      y: year || ""
    });
    const res = await fetch(url);
    if (!res.ok) return null;
    const data = await res.json().catch(()=> null);
    if (!data || data.Response === "False") return null;
    // imdbRating like "8.2"
    return data.imdbRating && data.imdbRating !== "N/A" ? data.imdbRating : null;
  }

  function minutesToHours(min){
    const m = Number(min || 0);
    if (!m) return "—";
    const h = Math.floor(m/60);
    const r = m%60;
    return h ? `${h}h ${r}m` : `${r}m`;
  }

  async function openMovieDetails(id){
    if (!requireKeyGuard()) return;

    // reset modal fields
    $("#movieTitle").textContent = "Loading…";
    $("#moviePoster").src = "./assets/placeholder.jpg";
    $("#movieOverview").textContent = "";
    $("#movieRuntime").textContent = "Runtime: —";
    $("#movieGenres").textContent = "Genres: —";
    $("#movieRelease").textContent = "Release: —";
    $("#tmdbRating").textContent = "—";
    $("#imdbRating").textContent = "—";
    $("#imdbHint").style.display = OMDB_KEY ? "none" : "block";
    $("#trailerLink").style.display = "none";

    movieModal.show();

    try{
      const [details, videos] = await Promise.all([
        tmdbFetch(`/movie/${id}`, {}),
        tmdbFetch(`/movie/${id}/videos`, {})
      ]);

      const title = details.title || "Movie";
      const year = formatYear(details.release_date);
      const poster = posterUrl(details.poster_path);
      const genres = (details.genres || []).map(g => g.name).slice(0,3).join(", ") || "—";
      const runtime = minutesToHours(details.runtime);
      const overview = details.overview || "No overview available.";

      $("#movieTitle").textContent = title;
      $("#moviePoster").src = poster;
      $("#movieOverview").textContent = overview;
      $("#movieRuntime").textContent = `Runtime: ${runtime}`;
      $("#movieGenres").textContent = `Genres: ${genres}`;
      $("#movieRelease").textContent = `Release: ${details.release_date || "—"}`;
      $("#tmdbRating").textContent = (details.vote_average != null) ? Number(details.vote_average).toFixed(1) : "—";
      $("#tmdbLink").href = `https://www.themoviedb.org/movie/${id}`;

      // Trailer (YouTube)
      const vids = videos.results || [];
      const trailer = vids.find(v => (v.site === "YouTube" && /trailer/i.test(v.type)));
      if (trailer && trailer.key){
        $("#trailerLink").href = `https://www.youtube.com/watch?v=${trailer.key}`;
        $("#trailerLink").style.display = "inline-flex";
      }

      // Optional IMDb rating via OMDb
      if (OMDB_KEY){
        const imdb = await fetchOmdbImdbRating(title, year);
        $("#imdbRating").textContent = imdb || "—";
      }
    } catch(err){
      console.error(err);
      $("#movieTitle").textContent = "Failed to load";
      $("#movieOverview").textContent = err.message || "Error.";
    }
  }

  // Events
  btnSearch.addEventListener("click", () => {
    const q = (searchInput.value || "").trim();
    state.query = q;
    state.mode = q ? "search" : "discover";
    state.page = 1;
    loadInitial();
  });

  searchInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") btnSearch.click();
  });

  btnRefresh.addEventListener("click", () => loadInitial());

  btnLoadMore.addEventListener("click", () => loadMore());

  sortSelect.addEventListener("change", () => {
    state.sort = sortSelect.value;
    state.page = 1;
    loadInitial();
  });

  btnShowSetup.addEventListener("click", () => setupModal.show());

  // Init
  $("#year").textContent = new Date().getFullYear();
  renderCategoryPills();
  loadInitial();
})();

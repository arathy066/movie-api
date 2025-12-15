// server.js
require("dotenv").config();

const express = require("express");
const cors = require("cors");
const db = require("./db");

const app = express();
app.use(cors());
app.use(express.json());

// ✅ Health check
app.get("/", (req, res) => {
  res.json({ message: "Movie API running ✅", db: process.env.SQL_DBNAME });
});

// ✅ DEBUG: show what routes are registered
app.get("/routes", (req, res) => {
  const routes = [];
  app._router.stack.forEach((layer) => {
    if (layer.route?.path) {
      const methods = Object.keys(layer.route.methods).map((m) =>
        m.toUpperCase()
      );
      routes.push({ path: layer.route.path, methods });
    }
  });
  res.json(routes);
});

// -------------------------
// Helpers
// -------------------------
function isPositiveInt(value) {
  const n = Number(value);
  return Number.isInteger(n) && n > 0;
}

// -------------------------
// GENRES
// Table: genres (genre_id, name)
// -------------------------
app.get("/genres", async (req, res) => {
  try {
    const [rows] = await db.query("SELECT * FROM genres ORDER BY name ASC");
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get("/genres/:id", async (req, res) => {
  const { id } = req.params;
  if (!isPositiveInt(id))
    return res.status(400).json({ error: "Invalid genre id" });

  try {
    const [rows] = await db.query(
      "SELECT * FROM genres WHERE genre_id = ?",
      [Number(id)]
    );
    if (rows.length === 0)
      return res.status(404).json({ error: "Genre not found" });
    res.json(rows[0]);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Movies for a genre
app.get("/genres/:id/movies", async (req, res) => {
  const { id } = req.params;
  if (!isPositiveInt(id))
    return res.status(400).json({ error: "Invalid genre id" });

  try {
    const [rows] = await db.query(
      `
      SELECT m.*
      FROM movies m
      JOIN movie_genres mg ON mg.movie_id = m.movie_id
      WHERE mg.genre_id = ?
      ORDER BY m.title ASC
      `,
      [Number(id)]
    );
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// -------------------------
// CERTIFICATIONS
// Table: certifications (certification_id, code, region, description)
// -------------------------
app.get("/certifications", async (req, res) => {
  try {
    const [rows] = await db.query(
      "SELECT * FROM certifications ORDER BY code ASC"
    );
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// -------------------------
// MOVIES (with filters)
// Table: movies (movie_id, title, synopsis, release_date, runtime_min, certification_id, language)
// -------------------------
app.get("/movies", async (req, res) => {
  const { search, genre_id, certification, limit } = req.query;

  const where = [];
  const params = [];

  // title search
  if (search && String(search).trim()) {
    where.push("m.title LIKE ?");
    params.push(`%${String(search).trim()}%`);
  }

  // certification filter by CODE (PG-13, R, etc.) via JOIN
  let joinCert = "";
  if (certification && String(certification).trim()) {
    joinCert =
      "JOIN certifications c ON c.certification_id = m.certification_id";
    where.push("c.code = ?");
    params.push(String(certification).trim());
  }

  // genre filter
  let joinGenre = "";
  if (genre_id && isPositiveInt(genre_id)) {
    joinGenre = "JOIN movie_genres mg ON mg.movie_id = m.movie_id";
    where.push("mg.genre_id = ?");
    params.push(Number(genre_id));
  }

  const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const safeLimit = isPositiveInt(limit) ? Math.min(Number(limit), 100) : 50;

  try {
    const [rows] = await db.query(
      `
      SELECT DISTINCT m.*
      FROM movies m
      ${joinCert}
      ${joinGenre}
      ${whereSql}
      ORDER BY m.title ASC
      LIMIT ?
      `,
      [...params, safeLimit]
    );

    res.json({ count: rows.length, results: rows });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// single movie by id (movie_id)
app.get("/movies/:id", async (req, res) => {
  const { id } = req.params;

  if (!isPositiveInt(id))
    return res.status(400).json({ error: "Invalid movie id" });

  try {
    const [rows] = await db.query(
      "SELECT * FROM movies WHERE movie_id = ?",
      [Number(id)]
    );

    if (rows.length === 0)
      return res.status(404).json({ error: "Movie not found" });

    res.json(rows[0]);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Genres for a movie
app.get("/movies/:id/genres", async (req, res) => {
  const { id } = req.params;
  if (!isPositiveInt(id))
    return res.status(400).json({ error: "Invalid movie id" });

  try {
    const [rows] = await db.query(
      `
      SELECT g.*
      FROM genres g
      JOIN movie_genres mg ON mg.genre_id = g.genre_id
      WHERE mg.movie_id = ?
      ORDER BY g.name ASC
      `,
      [Number(id)]
    );
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Ratings summary
app.get("/movies/:id/ratings", async (req, res) => {
  const { id } = req.params;
  if (!isPositiveInt(id))
    return res.status(400).json({ error: "Invalid movie id" });

  try {
    const [rows] = await db.query(
      `
      SELECT COUNT(*) AS rating_count,
             ROUND(AVG(rating), 2) AS avg_rating
      FROM movie_ratings
      WHERE movie_id = ?
      `,
      [Number(id)]
    );
    res.json(rows[0]);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// -------------------------
// RATINGS (movie_ratings)
// Table: movie_ratings (user_id, movie_id, rating, rated_at, review)
// -------------------------

// ✅ Add rating (Insert OR Update if already exists)
app.post("/movies/:movie_id/ratings", async (req, res) => {
  const { movie_id } = req.params;
  const { user_id, rating, review } = req.body;

  if (!isPositiveInt(movie_id))
    return res.status(400).json({ error: "Invalid movie_id" });
  if (!isPositiveInt(user_id))
    return res.status(400).json({ error: "Invalid user_id" });

  const r = Number(rating);
  if (!Number.isFinite(r) || r < 1 || r > 10) {
    return res.status(400).json({ error: "rating must be between 1 and 10" });
  }

  try {
    await db.query(
      `
      INSERT INTO movie_ratings (user_id, movie_id, rating, review)
      VALUES (?, ?, ?, ?)
      ON DUPLICATE KEY UPDATE
        rating = VALUES(rating),
        review = VALUES(review),
        rated_at = CURRENT_TIMESTAMP
      `,
      [Number(user_id), Number(movie_id), r, review ?? null]
    );

    res.status(201).json({
      message: "Rating saved/updated ✅",
      user_id: Number(user_id),
      movie_id: Number(movie_id),
      rating: r,
      review: review ?? null,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ✅ Delete rating (by user_id + movie_id)
app.post("/movies/:movie_id/ratings/delete", async (req, res) => {
  const { movie_id } = req.params;
  const { user_id } = req.body;

  if (!isPositiveInt(movie_id))
    return res.status(400).json({ error: "Invalid movie_id" });
  if (!isPositiveInt(user_id))
    return res.status(400).json({ error: "Invalid user_id" });

  try {
    const [result] = await db.query(
      `DELETE FROM movie_ratings WHERE movie_id = ? AND user_id = ?`,
      [Number(movie_id), Number(user_id)]
    );

    if (result.affectedRows === 0)
      return res.status(404).json({ error: "Rating not found" });

    res.json({ message: "Rating deleted ✅" });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ✅ Re-rate (history style) — only works if table allows multiple rows per user/movie
app.post("/movies/:movie_id/ratings/review", async (req, res) => {
  const { movie_id } = req.params;
  const { user_id, rating, review } = req.body;

  if (!isPositiveInt(movie_id))
    return res.status(400).json({ error: "Invalid movie_id" });
  if (!isPositiveInt(user_id))
    return res.status(400).json({ error: "Invalid user_id" });

  const r = Number(rating);
  if (!Number.isFinite(r) || r < 1 || r > 10) {
    return res.status(400).json({ error: "rating must be between 1 and 10" });
  }

  try {
    await db.query(
      `INSERT INTO movie_ratings (user_id, movie_id, rating, review)
       VALUES (?, ?, ?, ?)`,
      [Number(user_id), Number(movie_id), r, review ?? null]
    );

    res.status(201).json({ message: "Re-rating saved ✅" });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// -------------------------
// USERS
// Table: users (user_id, email, display_name, created_at)
// -------------------------
app.get("/users", async (req, res) => {
  try {
    const [rows] = await db.query(
      "SELECT * FROM users ORDER BY user_id DESC LIMIT 100"
    );
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get("/users/:id", async (req, res) => {
  const { id } = req.params;
  if (!isPositiveInt(id))
    return res.status(400).json({ error: "Invalid user id" });

  try {
    const [rows] = await db.query(
      "SELECT * FROM users WHERE user_id = ?",
      [Number(id)]
    );

    if (rows.length === 0)
      return res.status(404).json({ error: "User not found" });

    res.json(rows[0]);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// -------------------------
const PORT = process.env.PORT || 3000;
app.listen(PORT, () =>
  console.log(`✅ Server running on http://localhost:${PORT}`)
);

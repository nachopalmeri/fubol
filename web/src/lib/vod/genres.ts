/**
 * Cinemeta y los addons mandan los géneros en inglés. La familia lee en
 * castellano, así que los nombres conocidos se traducen; uno desconocido se
 * muestra tal cual antes que perderlo.
 */
const GENRES_ES: Record<string, string> = {
  action: "Acción",
  adventure: "Aventura",
  animation: "Animación",
  biography: "Biografía",
  comedy: "Comedia",
  crime: "Policial",
  documentary: "Documental",
  drama: "Drama",
  family: "Familia",
  fantasy: "Fantasía",
  "film-noir": "Cine negro",
  "game-show": "Concursos",
  history: "Historia",
  horror: "Terror",
  music: "Música",
  musical: "Musical",
  mystery: "Misterio",
  news: "Noticias",
  "reality-tv": "Reality",
  romance: "Romance",
  "sci-fi": "Ciencia ficción",
  "science fiction": "Ciencia ficción",
  sport: "Deporte",
  sports: "Deporte",
  "talk-show": "Entrevistas",
  thriller: "Suspenso",
  war: "Bélica",
  western: "Western",
};

export function genreEs(genre: string): string {
  return GENRES_ES[genre.trim().toLowerCase()] ?? genre;
}

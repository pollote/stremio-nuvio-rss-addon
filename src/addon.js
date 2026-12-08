const { fetchAllFeeds } = require('./rssService');
const { fetchCinemeta } = require('./cinemeta');
const core = require('./addonCore');

function withDefaultDeps(deps = {}) {
  return {
    fetchAllFeeds: deps.fetchAllFeeds || fetchAllFeeds,
    fetchCinemeta: deps.fetchCinemeta || fetchCinemeta,
    fetchCinemetaFull: deps.fetchCinemetaFull,
    searchCinemeta: deps.searchCinemeta,
  };
}

module.exports = {
  getManifest: core.getManifest,
  getCatalog: (config, params, deps) => core.getCatalog(config, params, withDefaultDeps(deps)),
  getMeta: (config, params, deps) => core.getMeta(config, params, withDefaultDeps(deps)),
  getStreams: (config, params, deps) => core.getStreams(config, params, withDefaultDeps(deps)),
  parseStremioId: core.parseStremioId,
  titlesMatch: core.titlesMatch,
  formatStreamsForItem: core.formatStreamsForItem,
};

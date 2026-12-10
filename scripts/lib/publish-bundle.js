'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { registeredThemes, normalizeThemeSlug } = require('./theme-registry');

const ALLOWED_STYLES = {
  has(style) { return Boolean(normalizeThemeSlug(process.cwd(), style)); },
};

function loadBundle(bundlePath) {
  return JSON.parse(fs.readFileSync(bundlePath, 'utf8'));
}

function isRelativePath(value) {
  return typeof value === 'string'
    && value.length > 0
    && !path.posix.isAbsolute(value)
    && !path.win32.isAbsolute(value)
    && !/^[A-Za-z]:/.test(value)
    && !value.split('/').includes('..')
    && value === value.replaceAll('\\', '/');
}

function isCalendarDate(value) {
  const match = /^(\d{4})(\d{2})(\d{2})$/.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  return year > 0
    && date.getUTCFullYear() === year
    && date.getUTCMonth() === month - 1
    && date.getUTCDate() === day;
}

function isExistingLegacyTarget(bundle, root) {
  if (bundle.html_path !== `docs/${bundle.slug}.html`
      || bundle.meta_path !== `${bundle.html_path}.meta.yaml`) return false;
  try {
    const base = fs.realpathSync(root);
    const html = path.resolve(base, bundle.html_path);
    const meta = path.resolve(base, bundle.meta_path);
    for (const file of [html, meta]) {
      const stat = fs.lstatSync(file);
      if (!stat.isFile() || stat.isSymbolicLink() || fs.realpathSync(file) !== file) return false;
    }
    const yaml = require('../../assets/home/vendor/js-yaml.min.js');
    const stored = yaml.load(fs.readFileSync(meta, 'utf8'));
    return Boolean(stored && !Array.isArray(stored) && stored.path === bundle.html_path);
  } catch (_) {
    return false;
  }
}

function validateBundle(bundle, { root = process.cwd() } = {}) {
  const errors = [];
  const add = (field, message) => errors.push({ field, message });

  if (!bundle || typeof bundle !== 'object' || Array.isArray(bundle)) {
    return { valid: false, errors: [{ field: 'bundle', message: 'must be an object' }] };
  }

  const slug = bundle.slug;
  if (typeof slug !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) {
    add('slug', 'must use lowercase kebab-case');
  } else if (/^\d{8}-/.test(slug)) {
    add('slug', 'must not start with YYYYMMDD-');
  }

  const expectedHtml = typeof slug === 'string'
    ? new RegExp(`^docs/\\d{8}-${slug.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\.html$`)
    : null;
  const datedPath = typeof bundle.html_path === 'string' && expectedHtml && expectedHtml.test(bundle.html_path);
  if (!datedPath && !isExistingLegacyTarget(bundle, root)) {
    add('html_path', `must be docs/YYYYMMDD-${slug}.html or an existing exact legacy target with matching sidecar`);
  } else if (datedPath && !isCalendarDate(bundle.html_path.slice(5, 13))) {
    add('html_path', 'YYYYMMDD prefix must be a valid calendar date');
  }
  if (bundle.meta_path !== `${bundle.html_path}.meta.yaml`) {
    add('meta_path', 'must equal html_path + .meta.yaml');
  }
  if (bundle.asset_dir !== `assets/img/${slug}`) {
    add('asset_dir', 'must be assets/img/${slug}');
  }
  if (bundle.manifest_path !== `${bundle.asset_dir}/manifest.json`) {
    add('manifest_path', 'must be asset_dir/manifest.json');
  }

  try {
    const url = new URL(bundle.source_url);
    if (!['http:', 'https:'].includes(url.protocol)) throw new Error('protocol');
  } catch (_) {
    add('source_url', 'must be a valid http(s) URL');
  }

  if (!normalizeThemeSlug(process.cwd(), bundle.style)) {
    add('style', 'must be a registered repository theme');
  }
  if (typeof bundle.category !== 'string' || bundle.category.trim() === '') add('category', 'must be non-empty');
  if (!Array.isArray(bundle.keywords) || bundle.keywords.length === 0
      || bundle.keywords.some((value) => typeof value !== 'string' || value.trim() === '')) {
    add('keywords', 'must be a non-empty array of non-empty strings');
  }

  // `wiki` is optional: LLM Wiki was retired on 2026-12-10. When present the
  // paths are still validated so a legacy bundle cannot smuggle traversal.
  if (bundle.wiki && typeof bundle.wiki === 'object') {
    if (!isRelativePath(bundle.wiki.raw_path)) add('wiki.raw_path', 'must be a relative path when provided');
    if (!isRelativePath(bundle.wiki.knowledge_path)) add('wiki.knowledge_path', 'must be a relative path when provided');
  }

  return { valid: errors.length === 0, errors };
}

function bundleAllowlist(bundle) {
  return [
    bundle.html_path,
    bundle.meta_path,
    `${bundle.asset_dir}/**`,
    '_index.yaml',
    'index.html',
  ];
}

module.exports = { ALLOWED_STYLES, loadBundle, validateBundle, bundleAllowlist };

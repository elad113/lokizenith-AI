/**
 * BUI-42: keep incomplete GFM tables stable while an answer is still streaming.
 * Incomplete last rows are padded to the header width so marked does not
 * rebuild the table (column count jumps, cursor on last-child::after vanishes).
 */
(function (root) {
  'use strict';

  var SEP = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?\s*$/;
  var ROW = /^\s*\|/;

  function splitCells(line) {
    var s = String(line || '').trim();
    if (s.startsWith('|')) s = s.slice(1);
    if (s.endsWith('|')) s = s.slice(0, -1);
    return s.split('|').map(function (c) { return c.trim(); });
  }

  function padRow(line, cols) {
    var cells = splitCells(line);
    while (cells.length < cols) cells.push('');
    if (cells.length > cols) cells = cells.slice(0, cols);
    return '| ' + cells.join(' | ') + ' |';
  }

  function isSep(line) {
    return SEP.test(String(line || ''));
  }

  function isRow(line) {
    return ROW.test(String(line || ''));
  }

  /**
   * @param {string} text
   * @returns {string}
   */
  function stabilizeStreamingMarkdown(text) {
    var src = String(text || '');
    if (src.indexOf('|') < 0) return src;
    var lines = src.split('\n');
    var out = lines.slice();
    var i = 0;
    while (i < out.length) {
      if (!isRow(out[i]) || (i > 0 && isRow(out[i - 1]))) { i++; continue; }
      var start = i;
      var header = out[i];
      var j = i + 1;
      // Skip one optional blank line between header and separator (rare).
      var sepAt = -1;
      if (j < out.length && isSep(out[j])) sepAt = j;
      else if (j + 1 < out.length && !out[j].trim() && isSep(out[j + 1])) sepAt = j + 1;
      if (sepAt < 0) {
        // Header (and maybe a partial next line) arrived but no separator yet:
        // render a 1-row table so the block does not flip between a paragraph and a table.
        var cols = Math.max(1, splitCells(header).length);
        var sepCells = [];
        for (var c = 0; c < cols; c++) sepCells.push('---');
        var held = [padRow(header, cols), '| ' + sepCells.join(' | ') + ' |'];
        var tail = [];
        for (var k = start + 1; k < out.length; k++) {
          if (isRow(out[k])) held.push(padRow(out[k], cols));
          else tail.push(out[k]);
        }
        out = out.slice(0, start).concat(held, tail);
        break;
      }
      var cols2 = Math.max(splitCells(header).length, splitCells(out[sepAt]).length, 1);
      out[start] = padRow(header, cols2);
      var sepCells2 = [];
      for (var c2 = 0; c2 < cols2; c2++) sepCells2.push('---');
      out[sepAt] = '| ' + sepCells2.join(' | ') + ' |';
      var r = sepAt + 1;
      while (r < out.length && isRow(out[r])) {
        out[r] = padRow(out[r], cols2);
        r++;
      }
      i = r;
    }
    return out.join('\n');
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { stabilizeStreamingMarkdown: stabilizeStreamingMarkdown };
  }
  root.stabilizeStreamingMarkdown = stabilizeStreamingMarkdown;
})(typeof window !== 'undefined' ? window : globalThis);

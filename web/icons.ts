// Tabler-derived outline paths and matching geometric icons.
// Tabler Icons: Copyright (c) 2020-2026 Paweł Kuna. MIT License.
// Permission is hereby granted, free of charge, to any person obtaining a copy
// of this software and associated documentation files (the "Software"), to deal
// in the Software without restriction, including without limitation the rights
// to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
// copies of the Software, and to permit persons to whom the Software is
// furnished to do so, subject to the following conditions:
// The above copyright notice and this permission notice shall be included in
// all copies or substantial portions of the Software.
// THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
// IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
// FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
// AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
// LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
// OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
// THE SOFTWARE.
const paths: Record<string, string[]> = {
  heading: ['M5 5v14M19 5v14M5 12h14'],
  bold: ['M7 5h6a3.5 3.5 0 0 1 0 7H7V5', 'M13 12h1a3.5 3.5 0 0 1 0 7H7v-7'],
  italic: ['M19 4h-9M14 20H5M15 4L9 20'],
  link: [
    'M10 13a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-2 2',
    'M14 11a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l2-2',
  ],
  bullet: ['M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01'],
  ordered: [
    'M10 6h10M10 12h10M10 18h10M4 4h1v5M4 14a1 1 0 0 1 2 0c0 1-2 2-2 4h2',
  ],
  task: ['M9 6h11M9 12h11M9 18h11M3 6l1 1 2-2M3 12l1 1 2-2M3 18l1 1 2-2'],
  code: ['M7 8l-4 4 4 4M17 8l4 4-4 4M14 4l-4 16'],
  table: ['M4 4h16v16H4zM4 9h16M9 9v11'],
  math: ['M18 4H6l6 8-6 8h12'],
  'inline-math': ['M4 12h4l3 8 5-16h4'],
  mermaid: ['M9 3h6v5H9zM3 16h6v5H3zM15 16h6v5h-6zM12 8v4M6 16v-4h12v4'],
  image: ['M4 4h16v16H4zM4 16l5-5 4 4 3-3 4 4', 'M14 8h.01'],
  plus: ['M12 5v14M5 12h14'],
  search: ['M10 3a7 7 0 1 0 0 14 7 7 0 0 0 0-14M15 15l6 6'],
  outline: ['M9 6h11M12 12h8M15 18h5M5 6v.01M8 12v.01M11 18v.01'],
  copy: ['M9 9h11v11H9z', 'M15 9V4H4v11h5'],
  page: ['M6 3h8l4 4v14H6z', 'M14 3v4h4', 'M9 12h6M9 16h6'],
};
export function icon(name: string) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  for (const [key, value] of Object.entries({
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': '1.75',
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    'aria-hidden': 'true',
    focusable: 'false',
    class: 'ui-icon',
  }))
    svg.setAttribute(key, value);
  for (const d of paths[name] ?? paths.plus!) {
    const path = document.createElementNS(svg.namespaceURI, 'path');
    path.setAttribute('d', d);
    svg.append(path);
  }
  return svg;
}

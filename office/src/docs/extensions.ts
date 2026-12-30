import { Extension, Node, type Editor } from '@tiptap/core'
import type { Node as PMNode } from '@tiptap/pm/model'
import { Plugin, PluginKey, TextSelection } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import { TableCell, TableHeader } from '@tiptap/extension-table'
import { cssLine, LH } from './model'

/* The editor's own pieces: paragraph spacing and indents, page breaks, cell colours, Tab, and
   find and replace. */

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    paragraphFormat: {
      setLineSpacing: (multiple: number | null) => ReturnType
      setParagraphSpacing: (o: { before?: number | null; after?: number | null }) => ReturnType
      indent: () => ReturnType
      outdent: () => ReturnType
    }
    pageBreak: {
      setPageBreak: () => ReturnType
    }
    search: {
      setSearch: (o: { query?: string; caseSensitive?: boolean; wholeWord?: boolean }) => ReturnType
      searchStep: (dir: 1 | -1) => ReturnType
      replaceCurrent: (text: string) => ReturnType
      replaceAll: (text: string) => ReturnType
    }
  }
}

const BLOCKS = ['paragraph', 'heading']
const STEP = 36 // half an inch

/** A length in CSS as points. */
function toPt(v: string): number | null {
  const m = /^(-?[\d.]+)(pt|px|em|in|cm|mm)?$/.exec(v.trim())
  if (!m) return null
  const n = parseFloat(m[1])
  const unit = m[2] ?? 'px'
  const pt = unit === 'pt' ? n : unit === 'px' ? n * 0.75 : unit === 'em' ? n * 11 : unit === 'in' ? n * 72 : unit === 'cm' ? (n * 72) / 2.54 : (n * 72) / 25.4
  return Math.round(pt * 10) / 10
}

const ptAttr = (css: 'marginLeft' | 'textIndent' | 'marginTop' | 'marginBottom', prop: string, allowNegative = false) => ({
  default: null,
  parseHTML: (el: HTMLElement): number | null => {
    const v = el.style[css]
    if (!v) return null
    const pt = toPt(v)
    return pt === null || (!allowNegative && pt <= 0) || pt === 0 ? null : pt
  },
  renderHTML: (attrs: Record<string, unknown>): Record<string, string> => {
    const key = { marginLeft: 'indent', textIndent: 'firstLine', marginTop: 'spaceBefore', marginBottom: 'spaceAfter' }[css]
    const v = attrs[key]
    return typeof v === 'number' ? { style: `${prop}: ${v}pt` } : {}
  }
})

export const ParagraphFormat = Extension.create({
  name: 'paragraphFormat',
  addGlobalAttributes() {
    return [
      {
        types: BLOCKS,
        attributes: {
          lineHeight: {
            default: null,
            parseHTML: (el: HTMLElement): number | string | null => {
              const v = el.style.lineHeight
              if (!v || v === 'normal') return null
              if (/^[\d.]+$/.test(v)) return Math.round((parseFloat(v) / LH) * 100) / 100
              if (/%$/.test(v)) return Math.round((parseFloat(v) / 100 / LH) * 100) / 100
              return /^[\d.]+(pt|px)$/.test(v) ? v : null
            },
            renderHTML: (attrs: Record<string, unknown>): Record<string, string> => {
              const v = attrs.lineHeight
              return typeof v === 'number' ? { style: `line-height: ${cssLine(v)}` } : typeof v === 'string' ? { style: `line-height: ${v}` } : {}
            }
          },
          indent: ptAttr('marginLeft', 'margin-left'),
          firstLine: ptAttr('textIndent', 'text-indent', true),
          spaceBefore: ptAttr('marginTop', 'margin-top', false),
          spaceAfter: ptAttr('marginBottom', 'margin-bottom', false)
        }
      }
    ]
  },
  addCommands() {
    const each =
      (change: (attrs: Record<string, unknown>) => Record<string, unknown>) =>
      ({ tr, state, dispatch }: { tr: import('@tiptap/pm/state').Transaction; state: import('@tiptap/pm/state').EditorState; dispatch?: unknown }): boolean => {
        const { from, to } = state.selection
        let found = false
        state.doc.nodesBetween(from, to, (node, pos) => {
          if (!BLOCKS.includes(node.type.name)) return true
          found = true
          if (dispatch) tr.setNodeMarkup(pos, undefined, { ...node.attrs, ...change(node.attrs) })
          return false
        })
        return found
      }
    return {
      setLineSpacing: (multiple) => each(() => ({ lineHeight: multiple })),
      setParagraphSpacing: (o) => each(() => ({ ...('before' in o ? { spaceBefore: o.before } : {}), ...('after' in o ? { spaceAfter: o.after } : {}) })),
      indent:
        () =>
        ({ editor, commands, ...rest }) => {
          if (editor.isActive('listItem')) return commands.sinkListItem('listItem')
          if (editor.isActive('taskItem')) return commands.sinkListItem('taskItem')
          return each((a) => ({ indent: Math.min(STEP * 10, (Math.round(((a.indent as number) ?? 0) / STEP) + 1) * STEP) }))(rest)
        },
      outdent:
        () =>
        ({ editor, commands, ...rest }) => {
          if (editor.isActive('listItem')) return commands.liftListItem('listItem')
          if (editor.isActive('taskItem')) return commands.liftListItem('taskItem')
          return each((a) => {
            const now = (a.indent as number) ?? 0
            const next = Math.max(0, Math.ceil(now / STEP - 1) * STEP)
            return { indent: next || null, firstLine: next ? a.firstLine : (a.firstLine as number) > 0 ? a.firstLine : null }
          })(rest)
        }
    }
  },
  addKeyboardShortcuts() {
    return {
      Tab: ({ editor }) => {
        if (editor.isActive('table')) return false
        if (editor.isActive('listItem') || editor.isActive('taskItem')) {
          editor.commands.indent()
          return true
        }
        if (editor.isActive('codeBlock')) return editor.commands.insertContent('    ')
        return editor.commands.insertContent('\t')
      },
      'Shift-Tab': ({ editor }) => {
        if (editor.isActive('table')) return false
        editor.commands.outdent()
        return true
      },
      'Mod-]': ({ editor }) => editor.commands.indent(),
      'Mod-[': ({ editor }) => editor.commands.outdent(),
      'Mod-\\': ({ editor }) => editor.chain().unsetAllMarks().clearNodes().run()
    }
  }
})

export const PageBreak = Node.create({
  name: 'pageBreak',
  // Before the hard break's Ctrl+Enter.
  priority: 150,
  group: 'block',
  atom: true,
  selectable: true,
  draggable: false,
  parseHTML() {
    return [
      { tag: 'div[data-type="page-break"]' },
      {
        tag: 'br',
        priority: 60,
        getAttrs: (el) => (/page-break-before:\s*always|break-before:\s*page/i.test((el as HTMLElement).getAttribute('style') ?? '') ? {} : false)
      },
      {
        tag: 'div',
        priority: 40,
        getAttrs: (el) => {
          const e = el as HTMLElement
          return !e.textContent?.trim() && /page-break-(before|after):\s*always|break-(before|after):\s*page/i.test(e.getAttribute('style') ?? '') ? {} : false
        }
      }
    ]
  },
  renderHTML() {
    return ['div', { 'data-type': 'page-break', style: 'break-after: page' }]
  },
  addCommands() {
    return {
      setPageBreak:
        () =>
        ({ chain, state }) => {
          const atEnd = state.selection.$to.pos >= state.doc.content.size - 1
          return chain()
            .insertContent(atEnd ? [{ type: this.name }, { type: 'paragraph' }] : { type: this.name })
            .run()
        }
    }
  },
  addKeyboardShortcuts() {
    return { 'Mod-Enter': () => this.editor.commands.setPageBreak() }
  }
})

const background = {
  backgroundColor: {
    default: null,
    parseHTML: (el: HTMLElement): string | null => el.style.backgroundColor || el.getAttribute('data-background') || null,
    renderHTML: (attrs: Record<string, unknown>): Record<string, string> => (attrs.backgroundColor ? { style: `background-color: ${attrs.backgroundColor as string}` } : {})
  }
}
export const Cell = TableCell.extend({
  addAttributes() {
    return { ...this.parent?.(), ...background }
  }
})
export const HeaderCell = TableHeader.extend({
  addAttributes() {
    return { ...this.parent?.(), ...background }
  }
})

/* ---------------- Find and replace ---------------- */

export interface Hit {
  from: number
  to: number
}
export interface SearchState {
  query: string
  caseSensitive: boolean
  wholeWord: boolean
  hits: Hit[]
  current: number
  deco: DecorationSet
}
export const searchKey = new PluginKey<SearchState>('search')

function findAll(doc: PMNode, query: string, caseSensitive: boolean, wholeWord: boolean): Hit[] {
  if (!query) return []
  const pattern = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const re = new RegExp(wholeWord ? `(?<![\\p{L}\\p{N}_])${pattern}(?![\\p{L}\\p{N}_])` : pattern, caseSensitive ? 'gu' : 'giu')
  const hits: Hit[] = []
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true
    let text = ''
    const at: number[] = []
    node.forEach((child, offset) => {
      const start = pos + 1 + offset
      if (child.isText) {
        for (let i = 0; i < child.text!.length; i++) at.push(start + i)
        text += child.text
      } else {
        at.push(start)
        text += '\ufffc'
      }
    })
    re.lastIndex = 0
    let m: RegExpExecArray | null
    while ((m = re.exec(text))) {
      if (!m[0].length) {
        re.lastIndex++
        continue
      }
      hits.push({ from: at[m.index], to: at[m.index + m[0].length - 1] + 1 })
      if (hits.length > 5000) return false
    }
    return false
  })
  return hits
}

const decorate = (doc: PMNode, hits: Hit[], current: number): DecorationSet =>
  DecorationSet.create(
    doc,
    hits.map((h, i) => Decoration.inline(h.from, h.to, { class: i === current ? 'search-hit current' : 'search-hit' }))
  )

interface SearchMeta {
  query?: string
  caseSensitive?: boolean
  wholeWord?: boolean
  current?: number
  /** Make the first hit from here the current one. */
  after?: number
}

export const Search = Extension.create({
  name: 'search',
  addProseMirrorPlugins() {
    return [
      new Plugin<SearchState>({
        key: searchKey,
        state: {
          init: () => ({ query: '', caseSensitive: false, wholeWord: false, hits: [], current: -1, deco: DecorationSet.empty }),
          apply(tr, prev, _old, state) {
            const meta = tr.getMeta(searchKey) as SearchMeta | undefined
            if (!meta && !(tr.docChanged && prev.query)) return prev.hits.length && tr.docChanged ? { ...prev, deco: prev.deco.map(tr.mapping, tr.doc) } : prev
            const next = { ...prev, ...meta }
            const hits = findAll(state.doc, next.query, next.caseSensitive, next.wholeWord)
            let current = next.current
            const from = meta?.after ?? (meta && ('query' in meta || 'caseSensitive' in meta || 'wholeWord' in meta) ? state.selection.from : undefined)
            if (from !== undefined) {
              const i = hits.findIndex((h) => h.from >= from)
              current = hits.length ? (i < 0 ? 0 : i) : -1
            } else current = hits.length ? Math.min(Math.max(current, 0), hits.length - 1) : -1
            return { query: next.query, caseSensitive: next.caseSensitive, wholeWord: next.wholeWord, hits, current, deco: decorate(state.doc, hits, current) }
          }
        },
        props: {
          decorations: (state) => searchKey.getState(state)?.deco
        }
      })
    ]
  },
  addCommands() {
    return {
      setSearch:
        (o) =>
        ({ tr, dispatch }) => {
          if (dispatch) tr.setMeta(searchKey, o)
          return true
        },
      searchStep:
        (dir) =>
        ({ tr, state, dispatch }) => {
          const s = searchKey.getState(state)
          if (!s?.hits.length) return false
          const n = s.hits.length
          const i = s.current < 0 ? (dir > 0 ? 0 : n - 1) : (s.current + dir + n) % n
          if (dispatch) {
            tr.setMeta(searchKey, { current: i })
            tr.setSelection(TextSelection.create(tr.doc, s.hits[i].from, s.hits[i].to))
            tr.scrollIntoView()
          }
          return true
        },
      replaceCurrent:
        (text) =>
        ({ tr, state, dispatch }) => {
          const s = searchKey.getState(state)
          const h = s && s.current >= 0 ? s.hits[s.current] : undefined
          if (!h) return false
          if (dispatch) {
            if (text) tr.insertText(text, h.from, h.to)
            else tr.delete(h.from, h.to)
            tr.setMeta(searchKey, { after: h.from + text.length })
            const next = h.from + text.length
            tr.setSelection(TextSelection.create(tr.doc, next))
          }
          return true
        },
      replaceAll:
        (text) =>
        ({ tr, state, dispatch }) => {
          const s = searchKey.getState(state)
          if (!s?.hits.length) return false
          if (dispatch) {
            for (const h of [...s.hits].reverse()) {
              if (text) tr.insertText(text, h.from, h.to)
              else tr.delete(h.from, h.to)
            }
            tr.setMeta(searchKey, { after: 0 })
          }
          return true
        }
    }
  }
})

/** Where the search is, for the find bar. */
export function searchState(editor: Editor | null): { hits: number; current: number } {
  const s = editor ? searchKey.getState(editor.state) : undefined
  return { hits: s?.hits.length ?? 0, current: s?.current ?? -1 }
}

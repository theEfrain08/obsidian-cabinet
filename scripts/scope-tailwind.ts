import { list } from 'postcss'
import type { ChildNode, Plugin } from 'postcss'

// Match the workbench and portal hosts themselves as well as their descendants.
// Keep :where for theme/properties; use :is (0,2,0 with a utility class) for
// unwrapped utilities so they beat Obsidian's app.css and our (0,1,1) base resets.
const scope = ':where(.cb-root, .cb-root *)'
const utilityScope = ':is(.cb-root, .cb-root *)'
const layers = new Set(['properties', 'theme', 'base', 'components'])
const privateVars = (value: string) => value.replaceAll('--tw-', '--cb-tw-')

export const scopeTailwind: Plugin = {
  postcssPlugin: 'cabinet-scope-tailwind',
  Once(root) {
    const utilityNodes: ChildNode[] = []

    root.walkAtRules('layer', (layer) => {
      const name = layer.params.trim()
      if (name === 'theme' || name === 'properties' || name === 'utilities') {
        const prefix = name === 'utilities' ? utilityScope : scope
        if (layer.nodes) {
          layer.walkRules((rule) => {
            // Nested selectors inherit their parent scope. Keyframe stops aren't selectors.
            for (
              let parent = rule.parent;
              parent && parent !== layer;
              parent = parent.type === 'root' ? undefined : parent.parent
            ) {
              if (
                parent.type === 'rule' ||
                (parent.type === 'atrule' && parent.name.endsWith('keyframes'))
              )
                return
            }
            rule.selectors =
              name === 'theme' && rule.selectors.every((s) => s === ':root' || s === ':host')
                ? ['.cb-root']
                : rule.selectors.map(
                    (selector) => prefix + (selector.startsWith('*') ? selector.slice(1) : selector)
                  )
          })
        }
      }

      if (name === 'utilities') {
        if (layer.nodes) {
          utilityNodes.push(...layer.nodes)
        }
        layer.remove()
        return
      }

      const mapped = list
        .comma(name)
        .filter((key) => key !== 'utilities')
        .map((key) => (layers.has(key) ? 'cb-' + key : key))
      if (mapped.length === 0) {
        layer.remove()
        return
      }
      layer.params = mapped.join(', ')
    })

    // Emit unwrapped utilities after tokens.css and base.css resets.
    if (utilityNodes.length > 0) {
      root.append(utilityNodes)
    }

    // Registered properties and animation names are document-wide even in a scoped layer.
    root.walkAtRules('property', (rule) => {
      rule.params = privateVars(rule.params)
    })
    root.walkAtRules('keyframes', (rule) => {
      if (rule.params === 'spin') rule.params = 'cb-spin'
    })
    root.walkDecls((decl) => {
      decl.prop = privateVars(decl.prop)
      decl.value = privateVars(decl.value)
      if (decl.prop === '--animate-spin' || decl.prop === 'animation') {
        decl.value = decl.value.replace(/(^|\s)spin\b/g, '$1cb-spin')
      }
    })
  }
}

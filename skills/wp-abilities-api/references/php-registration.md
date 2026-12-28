# PHP registration quick guide

Key concepts and entrypoints for the WordPress Abilities API:

- Register ability categories and abilities in PHP.
- Use the Abilities API init hooks to ensure registration occurs at the right lifecycle time.

## Hook order (critical)

**Categories must be registered before abilities.** Use the correct hooks:

1. `wp_abilities_api_categories_init` — Register categories here first.
2. `wp_abilities_api_init` — Register abilities here (after categories exist).

**Warning:** Registering abilities outside `wp_abilities_api_init` triggers `_doing_it_wrong()` and the registration will fail.

```php
// 1. Register category first
add_action( 'wp_abilities_api_categories_init', function() {
    wp_register_ability_category( 'my-plugin', [
        'label'       => __( 'My Plugin', 'my-plugin' ),
        'description' => __( 'Abilities provided by My Plugin.', 'my-plugin' ),
    ] );
} );

// 2. Then register abilities
add_action( 'wp_abilities_api_init', function() {
    wp_register_ability( 'my-plugin/get-info', [
        'label'               => __( 'Get Site Info', 'my-plugin' ),
        'description'         => __( 'Returns basic site information.', 'my-plugin' ),
        'category'            => 'my-plugin',
        'execute_callback'    => 'my_plugin_get_info_callback',
        'permission_callback' => 'my_plugin_get_info_permissions',
        'meta'                => [
            'public'      => true, // WP 7.1+: seeds show_in_rest and is inherited by MCP Adapter 0.6.0+.
            'annotations' => [
                'readonly'    => true,
                'destructive' => false,
                'idempotent'  => true,
            ],
        ],
    ] );
} );
```

## Common primitives

- `wp_register_ability_category( $category_id, $args )`
- `wp_register_ability( $ability_id, $args )`

## Key arguments for `wp_register_ability()`

| Argument | Required? | Description |
|----------|-----------|-------------|
| `label` | **Required** | Human-readable name for UI (e.g., command palette). |
| `description` | **Required** | What the ability does. |
| `category` | **Required** | Category ID (must be registered first via `wp_abilities_api_categories_init`). |
| `execute_callback` | **Required** | Function that runs when the ability is invoked. Receives mixed input (per `input_schema`), returns mixed result or `WP_Error`. |
| `permission_callback` | **Required** | Function that checks whether the current user may execute. Receives the same mixed input as `execute_callback`; returns `bool` or `WP_Error`. WP core throws `InvalidArgumentException` if this is missing — there is no implicit default. |
| `input_schema` | Optional | JSON Schema for expected input (enables validation). Required when the ability accepts input. |
| `output_schema` | Optional | JSON Schema for returned output (enables validation of the result). |
| `meta.public` | Optional (default `false`, WP 7.1+) | Unified public exposure flag. Seeds `meta.show_in_rest` and is inherited by the WordPress MCP Adapter (0.6.0+) unless a channel-specific flag overrides it. |
| `meta.show_in_rest` | Optional (inherits `meta.public` on 7.1+, else `false`) | Per-channel override for the `wp-abilities/v1` REST API namespace. Set explicitly alongside `meta.public` when supporting WP 6.9-7.0, or set `false` to opt a public ability out of REST. |
| `meta.mcp.public` | Optional (inherits `meta.public` on MCP Adapter 0.6.0+, else `false`) | Per-channel override for the WordPress MCP Adapter plugin/package. Set `true` for MCP-only exposure (or older adapter versions), or `false` to opt a `meta.public` ability out of MCP. |
| `meta.mcp.type` | Optional (default `'tool'`) | One of `'tool'`, `'resource'`, `'prompt'`. Controls how the WordPress MCP Adapter projects the ability. Values outside this enum silently coerce to `'tool'`. |
| `meta.annotations.readonly` | **Strongly recommended** (default `null`) | `true` if the ability does not modify its environment. |
| `meta.annotations.destructive` | **Strongly recommended** (default `null`) | `true` if the ability may perform destructive updates. `false` for additive-only updates. |
| `meta.annotations.idempotent` | **Strongly recommended** (default `null`) | `true` if calling the ability repeatedly with the same arguments has no additional effect. |

The three annotations under `meta.annotations` are hints for direct PHP calls, so a missing or `null` value is silently legal there, but core's REST run controller uses them to choose the HTTP method: `readonly: true` maps to `GET`, `destructive: true` with `idempotent: true` maps to `DELETE`, and everything else maps to `POST` (sending the wrong HTTP method returns `405`). MCP, Command Palette, agent surfaces, and review tooling also reason about ability safety from these values *without* invoking the callback. A `readonly: null` ability is treated as "behavior unknown," which is a worse signal than either `true` or `false`. Treat the absence of an annotation as a bug, not a default.

### Exposure flags: `meta.public` (7.1+) and channel overrides

WordPress 7.1 introduced `meta.public` as a single high-level exposure flag (`$meta['show_in_rest'] ?? $meta['public'] ?? false`), and the WordPress MCP Adapter (0.6.0+) inherits it the same way:

- Set `'public' => true` when an ability is generally intended for external clients (REST, MCP, agents).
- Use `meta.show_in_rest` or `meta.mcp.public` as per-channel overrides. For example, `'public' => true, 'show_in_rest' => false` exposes an ability to MCP while hiding it from `wp-abilities/v1`, and `'public' => false, 'mcp' => [ 'public' => true ]` exposes it only over MCP. Because resolution uses null-coalescing semantics, an explicit `false` wins over `public => true`.
- If the plugin supports WordPress 6.9 or 7.0 (or MCP Adapter < 0.6.0), set `meta.show_in_rest => true` (and `meta.mcp.public => true` when targeting older adapters) alongside `meta.public => true`, since those older versions do not seed channel flags from `meta.public`.

## Recommended patterns

- Namespace ability IDs as `<plugin-slug>/<verb-noun>` (e.g., `my-plugin/get-info`, `my-plugin/update-thing`). Slash-separated.
- Treat IDs as stable API; changing an ID is a breaking change for any consumer that holds a reference.
- Use `input_schema` and `output_schema` for validation and to help AI agents understand usage.
- **Always include a `permission_callback`.** It is required on every registration — there is no implicit default.
- **Always set all three `meta.annotations` keys (`readonly`, `destructive`, `idempotent`) explicitly.** Leaving them at the `null` default broadcasts "behavior unknown" to every consumer that reads this metadata before invoking the ability. The cost of writing them is three lines; the cost of omitting them is opaque safety surface.

## References

- Abilities API handbook: https://developer.wordpress.org/apis/abilities-api/
- Dev note (6.9): https://make.wordpress.org/core/2025/11/10/abilities-api-in-wordpress-6-9/
- Dev note (7.1 `meta.public`): https://make.wordpress.org/core/2026/08/04/a-unified-public-exposure-flag-for-abilities-in-wordpress-7-1/
- WordPress MCP Adapter (`WordPress/mcp-adapter`): separate plugin/package; 0.6.0+ inherits `meta.public` unless `meta.mcp.public` explicitly overrides it. Verify meta-key behavior against the adapter version your plugin targets.

# Input: Read Explicit Keys and Unslash

**Prohibited**

- Storing, looping over, or passing along a whole `$_POST` / `$_GET` / `$_REQUEST` array. Every key the sender adds comes with it.

**Required**

- Read only the keys the handler expects, and apply `wp_unslash()` to each one before sanitizing it for its type.

**Exceptions:** None.

## Code

Shows: in a browser/admin POST handler, verify the request nonce and capability before writing; read only the keys the handler expects, unslash each one, and sanitize it for its type, instead of storing or looping over the whole request array.

```php
/*
 * Unsafe: the whole request array is stored. Any key the attacker adds is
 * saved with it, and no value is unslashed or sanitized.
 */
update_option( 'myplugin_settings', $_POST );

// Safe: browser/admin POST handler.
check_admin_referer( 'myplugin_save_settings' );
if ( ! current_user_can( 'manage_options' ) ) {
	wp_die( esc_html__( 'Operation not allowed.', 'myplugin' ), '', array( 'response' => 403 ) );
}

// Read the keys the form owns, unslash each one, and sanitize it for its type.
$color = wp_unslash( $_POST['color'] ?? '' );
if ( ! is_string( $color ) ) {
	wp_die( esc_html__( 'Invalid request.', 'myplugin' ), '', array( 'response' => 400 ) );
}
$color = sanitize_hex_color( $color );
if ( '' === $color || null === $color ) {
	wp_die( esc_html__( 'Invalid request.', 'myplugin' ), '', array( 'response' => 400 ) );
}
$columns = absint( wp_unslash( $_POST['columns'] ?? 0 ) );
if ( $columns < 1 || $columns > 6 ) {
	wp_die( esc_html__( 'Invalid request.', 'myplugin' ), '', array( 'response' => 400 ) );
}
$settings = array(
	'color'   => $color,
	'columns' => $columns,
	'title'   => sanitize_text_field( wp_unslash( $_POST['title'] ?? '' ) ),
);
update_option( 'myplugin_settings', $settings );
```

`absint()` only converts the submitted `columns` value; the range check decides whether it is acceptable. Use the range your feature allows.

## Attack methodology

Mass assignment

Security bulletins:
- CWE-915, Improperly Controlled Modification of Dynamically-Determined Object Attributes
- OWASP A08:2021, Software and Data Integrity Failures

- **Whole-array write → attacker-added key → setting the form never offered.** The handler saves `$_POST` as the settings array. The attacker adds a key the form does not show but the plugin reads later, such as a capability or "allow public access" setting, and the plugin trusts it on the next request. Fix: read explicit keys only, each unslashed and sanitized for its type.

# Database Operations: Raw SQL Imports

## Contents

- Rules: Prohibited, Required, Exceptions
- Code: a backup the plugin produced (keyed hash), where to store it, a file an administrator supplies
- Attack methodology: unverified backup import

**Prohibited**

This directive is an exception to the prohibitions on concatenating user input into SQL and executing SQL taken from request parameters. These still apply to imports:

- Running an import file that was not produced by the plugin, verified against its recorded hash, or supplied by an administrator.
- Using `unserialize()` or `maybe_unserialize()` on the contents of an import file. Use JSON (`wp_json_encode()` / `json_decode()`) for data that crosses a trust boundary.
- Setting backup or import files to world-writable permissions (`0777`, `0666`). Let WordPress defaults apply (`wp_mkdir_p()`, `FS_CHMOD_DIR` / `FS_CHMOD_FILE`).
- Storing backups where they can be downloaded or modified by anyone other than the plugin.

**Required**

An import is allowed only under the exception below, and every import must:

- Check a nonce and a capability (for example `manage_options`) before reading the file, and stop the request if either check fails.
- For a file the plugin produced: record a keyed hash at export (`hash_hmac()`), and verify it with `hash_equals()` before running any statement.
- For a file an administrator supplies: confirm it is a real upload with an allowed file name (`is_uploaded_file()`, `wp_check_filetype()`), and read it from PHP's temporary location. Check only the name, not the content, because PHP's type detection takes many SQL dumps for HTML or CSV. Do not move a database dump into the uploads folder, where it could be downloaded while the import runs.
- Check the return values of the file read, the upload, and the hash comparison, and stop the request when any of them fails.
- Store backups where they cannot be downloaded or modified by anyone other than the plugin.

**Exceptions**

- Raw SQL imports for backup or migration features, limited to files the plugin itself produced, verified against a keyed hash recorded at export (`hash_hmac()` compared with `hash_equals()`), or an administrator explicitly supplied, behind a capability check and nonce.

## Code

```php
// Unsafe: any visitor can post SQL, and it runs with the site's database privileges.
add_action( 'wp_ajax_nopriv_myplugin_import', static function () {
	global $wpdb;
	$wpdb->query( wp_unslash( $_POST['sql'] ?? '' ) );
} );

// Unsafe: the nonce and capability are checked, but the file in uploads is trusted as it is.
// Anyone who can write to that folder can replace it with their own SQL.
add_action( 'admin_post_myplugin_import', static function () {
	check_admin_referer( 'myplugin_import' );
	if ( ! current_user_can( 'manage_options' ) ) {
		wp_die( esc_html__( 'Operation not allowed.', 'myplugin' ), '', array( 'response' => 403 ) );
	}

	$uploads = wp_upload_dir();
	$sql     = file_get_contents( trailingslashit( $uploads['basedir'] ) . 'myplugin/backup.sql' );

	global $wpdb;
	foreach ( myplugin_split_statements( $sql ) as $statement ) {
		$wpdb->query( $statement );
	}
} );

// Safe, at export time: record a keyed hash of the SQL the plugin just wrote.
update_option( 'myplugin_backup_hmac', hash_hmac( 'sha256', $sql, wp_salt( 'auth' ) ), false );

// Safe, at import time: an administrator action, checked for a nonce and capability,
// that runs only a file whose signature matches the one recorded at export.
// myplugin_split_statements() is a hypothetical parser for the verified SQL.
add_action( 'admin_post_myplugin_import', static function () {
	check_admin_referer( 'myplugin_import' );
	if ( ! current_user_can( 'manage_options' ) ) {
		wp_die( esc_html__( 'Operation not allowed.', 'myplugin' ), '', array( 'response' => 403 ) );
	}

	/*
	 * myplugin_backup_file() is a hypothetical helper: it returns the backup's path in a
	 * folder outside the web root, or in one the server blocks direct requests to.
	 */
	$file = myplugin_backup_file();
	$sql  = is_readable( $file ) ? file_get_contents( $file ) : false;
	if ( false === $sql ) {
		wp_die( esc_html__( 'No backup file found.', 'myplugin' ), '', array( 'response' => 404 ) );
	}

	// A swapped or edited file fails the keyed hash recorded at export time.
	$expected = (string) get_option( 'myplugin_backup_hmac', '' );
	if ( ! hash_equals( $expected, hash_hmac( 'sha256', $sql, wp_salt( 'auth' ) ) ) ) {
		wp_die( esc_html__( 'Operation not allowed.', 'myplugin' ), '', array( 'response' => 403 ) );
	}

	global $wpdb;
	foreach ( myplugin_split_statements( $sql ) as $statement ) {
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery, WordPress.DB.PreparedSQL.NotPrepared -- Plugin-generated backup, administrator only.
		$wpdb->query( $statement );
	}
} );
```

Where the backup is stored: the second unsafe sample reads `uploads/myplugin/backup.sql`, and most servers serve the uploads folder directly. The keyed hash detects a changed file, not a downloaded one, so the safe sample also takes the path from a protected folder. Write backups outside the web root where the host allows it. Otherwise give the file an unguessable name and block direct requests to the folder; `.htaccess` rules do not apply on nginx, so say in the readme which server rule is needed.

Shows: an import file the administrator supplies. The administrator vouches for it, so there is no signature to check, but only a real upload with an SQL file name is accepted, and it is read from PHP's temporary location, so the dump never has a URL.

```php
// Unsafe: any logged-in user can upload, and the temporary file is read as it arrives, whatever its type.
add_action( 'admin_post_myplugin_upload_import', static function () {
	global $wpdb;
	$sql = file_get_contents( $_FILES['import']['tmp_name'] );
	foreach ( myplugin_split_statements( $sql ) as $statement ) {
		$wpdb->query( $statement );
	}
} );

// Safe: nonce and capability first, then the upload is checked and read where PHP put it.
// It is never moved into the uploads folder, where the dump would have a URL while the import runs.
add_action( 'admin_post_myplugin_upload_import', static function () {
	check_admin_referer( 'myplugin_upload_import' );
	if ( ! current_user_can( 'manage_options' ) ) {
		wp_die( esc_html__( 'Operation not allowed.', 'myplugin' ), '', array( 'response' => 403 ) );
	}

	// phpcs:ignore WordPress.Security.ValidatedSanitizedInput.InputNotSanitized -- A temporary path and a file name, both checked below.
	$file = $_FILES['import'] ?? array();
	$tmp  = is_string( $file['tmp_name'] ?? null ) ? $file['tmp_name'] : '';
	$name = is_string( $file['name'] ?? null ) ? sanitize_file_name( $file['name'] ) : '';
	if ( UPLOAD_ERR_OK !== ( $file['error'] ?? null ) || ! is_uploaded_file( $tmp ) ) {
		wp_die( esc_html__( 'No file uploaded.', 'myplugin' ), '', array( 'response' => 400 ) );
	}

	$type = wp_check_filetype( $name, array( 'sql' => 'text/plain' ) );
	if ( 'sql' !== strtolower( (string) $type['ext'] ) ) {
		wp_die( esc_html__( 'Only an SQL file can be imported.', 'myplugin' ), '', array( 'response' => 400 ) );
	}

	$sql = file_get_contents( $tmp );
	if ( false === $sql ) {
		wp_die( esc_html__( 'The file could not be read.', 'myplugin' ), '', array( 'response' => 400 ) );
	}

	global $wpdb;
	foreach ( myplugin_split_statements( $sql ) as $statement ) {
		// phpcs:ignore WordPress.DB.DirectDatabaseQuery, WordPress.DB.PreparedSQL.NotPrepared -- Administrator-supplied import, nonce and capability checked.
		$wpdb->query( $statement );
	}
} );
```

## Attack methodology

Unverified backup import

Security bulletins:
- CWE-345, Insufficient Verification of Data Authenticity
- OWASP A08:2021, Software and Data Integrity Failures
- CWE-89, Improper Neutralization of Special Elements used in an SQL Command (SQL Injection)
- OWASP A03:2021, Injection

- **Writable uploads folder → swapped backup file → administrator runs the import → arbitrary SQL → site takeover.** A file-write bug in another plugin, an upload flaw, or FTP access lets the attacker replace `backup.sql` with statements that create an administrator account or change `default_role`. The administrator then clicks Import in good faith. The nonce and capability checks pass, because the request is genuine, and the SQL runs with the site's full database privileges. Fix: record a keyed hash when the plugin exports the file and verify it with `hash_equals()` before running anything, and store backups where they cannot be modified or downloaded.

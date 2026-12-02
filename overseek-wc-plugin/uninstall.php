<?php
/**
 * OverSeek Integration for WooCommerce — Uninstall
 *
 * Fired when the plugin is deleted via the WordPress admin.
 * Removes all options, transients, and order meta created by the plugin.
 *
 * Note: This file is called by WordPress core, not by the plugin itself.
 * It only runs on full deletion (not deactivation) to preserve config
 * if the user is temporarily disabling the plugin.
 *
 * @package OverSeek
 */

// Abort if not called by WordPress uninstall.
if (!defined('WP_UNINSTALL_PLUGIN')) {
    exit;
}

/**
 * Recursively remove a directory and its contents.
 */
function overseek_uninstall_remove_dir(string $dir): void
{
    if ($dir === '' || !is_dir($dir)) {
        return;
    }

    $items = scandir($dir);
    if (!is_array($items)) {
        return;
    }

    foreach ($items as $item) {
        if ($item === '.' || $item === '..') {
            continue;
        }

        $path = trailingslashit($dir) . $item;
        if (is_dir($path)) {
            overseek_uninstall_remove_dir($path);
            continue;
        }

        if (file_exists($path)) {
            wp_delete_file($path);
        }
    }

    @rmdir($dir);
}

// ─── Options ────────────────────────────────────────────────────────────────
// All wp_options rows created by the plugin.
$options = array(
    'overseek_api_url',
    'overseek_account_id',
    'overseek_connection_config',
    'overseek_enable_tracking',
    'overseek_track_pageviews',
    'overseek_enable_chat',
    'overseek_enable_vitals',
    'overseek_vitals_sample_rate',
    'overseek_enable_bot_shield',
    'overseek_reviews_replace_form',
    'overseek_enable_google_product_review_feed',
    'overseek_reviews_accent_primary',
    'overseek_reviews_accent_secondary',
    'overseek_reviews_accent_tertiary',
    'overseek_require_consent',
    'overseek_cookie_retention_days',
    'overseek_storefront_pixel_config',
    'overseek_storefront_pixel_config_updated_at',
    'overseek_storefront_pixel_config_version',
    'overseek_storefront_chat_config',
    'overseek_storefront_chat_config_updated_at',
    'overseek_storefront_bot_shield_config',
    'overseek_storefront_review_config',
    'overseek_storefront_config_updated_at',
    'overseek_delivery_environment_generation',
    'overseek_email_relay_profiles',
    'overseek_email_relay_default_profile',
    'overseek_cache_version',
    'overseek_cache_upgrade_pending',
    'overseek_relay_api_key',
    'overseek_webhook_auth_token',
    'overseek_enable_processing_invoice_sync',
    'overseek_invoice_retention_days',
);

foreach ($options as $option) {
    delete_option($option);
}
delete_site_option('overseek_delivery_environment_generation');

// ─── Transients & Scheduled Hooks ───────────────────────────────────────────
$cron_hooks = array(
    'overseek_retry_tracking_events',
    'overseek_send_store_change',
    'overseek_refresh_pixel_config',
    'overseek_refresh_chat_config',
    'overseek_sync_blocked_crawlers',
    'overseek_invoice_cleanup_daily',
    'overseek_invoice_generate_for_processing_order',
);
foreach ($cron_hooks as $hook) {
    wp_unschedule_hook($hook);
}
if (function_exists('as_unschedule_all_actions')) {
    as_unschedule_all_actions('overseek_send_store_change', array(), 'overseek-store-sync');
}
delete_transient('_overseek_failed_events');
delete_transient('overseek_google_product_review_feed_xml_v2');

// Dynamic transients keyed by account ID hash. We can't know the exact hash,
// so query wp_options for any matching transient rows.
global $wpdb;
$wpdb->query(
    "DELETE FROM {$wpdb->options}
     WHERE option_name LIKE '_transient_overseek_pixels_%'
        OR option_name LIKE '_transient_timeout_overseek_pixels_%'
        OR option_name LIKE '_transient_overseek_chat_config_%'
        OR option_name LIKE '_transient_timeout_overseek_chat_config_%'
        OR option_name LIKE '_transient_overseek_blocked_agents_%'
        OR option_name LIKE '_transient_timeout_overseek_blocked_agents_%'
        OR option_name LIKE '_transient_overseek_delivery_options_%'
        OR option_name LIKE '_transient_timeout_overseek_delivery_options_%'
        OR option_name LIKE '_transient_os_bh_%'
        OR option_name LIKE '_transient_timeout_os_bh_%'
        OR option_name LIKE '_transient_os_review_rate_%'
        OR option_name LIKE '_transient_timeout_os_review_rate_%'
        OR option_name LIKE '_transient__os_fp_nonce_%'
        OR option_name LIKE '_transient_timeout__os_fp_nonce_%'
        OR option_name LIKE '_transient__os_fp_vel_%'
        OR option_name LIKE '_transient_timeout__os_fp_vel_%'"
);

// ─── Custom Tables ──────────────────────────────────────────────────────────
$custom_tables = array(
    $wpdb->prefix . 'overseek_delivery_inputs',
    $wpdb->prefix . 'overseek_receipt_journal',
    $wpdb->prefix . 'overseek_receipt_guards',
    $wpdb->prefix . 'overseek_receipt_resolutions',
);
foreach ($custom_tables as $table_name) {
    $wpdb->query("DROP TABLE IF EXISTS `{$table_name}`"); // phpcs:ignore WordPress.DB.PreparedSQL.InterpolatedNotPrepared
}

// ─── Order Meta ─────────────────────────────────────────────────────────────
// Remove plugin order meta from both wc_orders_meta (HPOS) and postmeta
// because HPOS compatibility sync can store copies in both tables.
$order_meta_keys = "'_overseek_tracked', '_overseek_pixel_tracked', '_overseek_event_id', '_overseek_invoice_private_path', '_overseek_invoice_file_name', '_overseek_invoice_ref', '_overseek_invoice_generated_at', '_overseek_invoice_status', '_overseek_invoice_error', '_overseek_invoice_renderer', '_overseek_invoice_renderer_version', '_overseek_invoice_diagnostic_reason', '_overseek_invoice_retry_count', '_os_fp_score', '_os_fp_factors', '_os_fp_suspicious', '_overseek_purchase_context', '_overseek_delivery_estimate_v1'";

$orders_meta_table = $wpdb->prefix . 'wc_orders_meta';
if ($wpdb->get_var("SHOW TABLES LIKE '{$orders_meta_table}'") === $orders_meta_table) {
    $wpdb->query(
        "DELETE FROM {$orders_meta_table}
         WHERE meta_key IN ({$order_meta_keys})"
    );
}
$wpdb->query(
    "DELETE FROM {$wpdb->postmeta}
     WHERE meta_key IN ({$order_meta_keys})"
);

// Remove retained private invoice files created by this plugin.
$uploads = wp_upload_dir();
$basedir = isset($uploads['basedir']) ? (string) $uploads['basedir'] : '';
if ($basedir !== '') {
    $invoice_dir = trailingslashit($basedir) . 'overseek-private/invoices';
    overseek_uninstall_remove_dir($invoice_dir);

    $parent_dir = trailingslashit($basedir) . 'overseek-private';
    if (is_dir($parent_dir)) {
        $remaining = scandir($parent_dir);
        if (is_array($remaining) && count($remaining) <= 2) {
            @rmdir($parent_dir);
        }
    }
}

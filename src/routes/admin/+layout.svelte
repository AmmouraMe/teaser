<script>
	let { children } = $props();
</script>

<div class="admin">
	{@render children()}
</div>

<style>
	/* The root layout disables selection site-wide, which is wrong for admin:
	   addresses, IPs and URLs have to be copied out of these pages. */
	.admin {
		display: contents;
	}
	.admin,
	.admin :global(*) {
		-webkit-user-select: text;
		-moz-user-select: text;
		user-select: text;
	}

	/* Admin is dark only. The stored light theme reaches every page (app.html),
	   and its sky showed around these dark columns. `:root` is there to outrank
	   the root layout's `html[data-theme='light'] body`, whatever order the
	   stylesheets load in. */
	:global(html:root:has(.admin)),
	:global(html:root:has(.admin) body) {
		background: #0e0e0e;
		color-scheme: dark;
	}
</style>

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
</style>

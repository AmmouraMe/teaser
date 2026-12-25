/**
 * Does a field's computed background look like a browser's autofill paint?
 *
 * The fallback for browsers that do not report `:-webkit-autofill`. Autofill
 * paints a solid colour (`rgb(…)`); the page's own fields are see-through
 * (`rgba(…)`), so those must never count, or they are repainted on every visit
 * and lose their fill and focus ring.
 *
 * @param {string} background  computed `background-color`
 * @param {string} ground      the theme's page colour, as `rgb(r, g, b)`
 */
export function looksAutofilled(background, ground) {
	return background.startsWith('rgb(') && background !== ground;
}

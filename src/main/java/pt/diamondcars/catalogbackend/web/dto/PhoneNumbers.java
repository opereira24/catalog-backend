package pt.diamondcars.catalogbackend.web.dto;

/**
 * Cleans a phone number as a person typed or pasted it, before it is validated and stored. The same
 * steps as {@code normalizePhone} in {@code dcbo/src/utils/validation.js} and in the Firestore
 * importer ({@code tools/firestore-import/src/transform.js}); change the three together.
 */
final class PhoneNumbers {

	private PhoneNumbers() {}

	/**
	 * Removes what people add for readability and what copying a number brings along:
	 *
	 * <ul>
	 *   <li>whitespace of any kind, including the non-breaking spaces pages use, and the invisible
	 *       direction marks phones add when a number is copied from a contact;
	 *   <li>the {@code (0)} of {@code +44 (0)20 7946 0000}, which is only dialled inside the
	 *       country: it goes away whole, otherwise the stored number would carry a wrong 0. Only
	 *       right after the country code ({@code +} and 1 to 3 digits, also written {@code (+44)});
	 *       anywhere else a 0 in parentheses is a digit of the number and stays;
	 *   <li>parentheses, dots and hyphens.
	 * </ul>
	 *
	 * <p>Anything else stays, so a value that is not a phone number still fails the format check.
	 *
	 * @param value the raw value, or {@code null}
	 * @return {@code null} when {@code value} is {@code null}; otherwise the cleaned value
	 */
	static String normalize(String value) {
		if (value == null) {
			return null;
		}
		return value
				.replaceAll("[\\s\\p{Z}\\p{Cf}]", "")
				.replaceFirst("^([(.-]*\\+\\d{1,3}[).-]*)\\(0\\)", "$1")
				.replaceAll("[().-]", "");
	}
}

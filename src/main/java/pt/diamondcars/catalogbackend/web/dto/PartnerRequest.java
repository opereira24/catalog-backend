package pt.diamondcars.catalogbackend.web.dto;

import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;

/**
 * Request payload for {@code POST}/{@code PUT /api/backoffice/partners/{id}} (TASK-004), ported
 * unchanged from {@code dcbo-backend}'s {@code PartnerRequest}, matching the fields {@code
 * dcbo/src/pages/partners.js}'s form collects and validates.
 *
 * <p>Reuses {@link ClientRequest}'s phone format: one canonical phone format server-side, the same
 * one {@code dcbo} checks with {@code isValidPhone} ({@code dcbo/src/utils/validation.js}).
 *
 * <p>The compact constructor cleans {@link #phone} ({@link PhoneNumbers#normalize}) before the
 * {@link Pattern} constraint runs, as {@code dcbo}'s {@code normalizePhone} does client-side:
 * without this, values the {@code dcbo} form accepts ({@code "912 345 678"}, {@code "+351 912 345
 * 678"}) would be rejected with 400. The cleaned value is also what gets persisted.
 *
 * <p>Never exposes or accepts an {@code id}. Never accepts {@code carsCount}/{@code
 * totalCommission}: both are derived server-side from a consignment car's sale and the reversal
 * of that sale (TASK-010), never written by the caller.
 *
 * @param name full name, required, 3 to 100 characters ({@code partners.js:53-55})
 * @param email optional, but must be a valid address when present ({@link Email} already treats
 *     {@code null}/blank as valid)
 * @param phone optional, same format as {@link ClientRequest#phone} when present, cleaned
 *     before validation/storage (see above)
 * @param notes optional, free text, max 1000 chars ({@code LIMITS.TEXT_LONG})
 */
public record PartnerRequest(
		@NotBlank @Size(min = 3, max = 100) String name,
		@Email @Size(max = 255) String email,
		@Pattern(regexp = PartnerRequest.OPTIONAL_PHONE_REGEXP) String phone,
		@Size(max = 1000) String notes) {

	/**
	 * {@link ClientRequest#PHONE_REGEXP} widened to also accept an empty string, since a partner's
	 * phone (unlike a client's) is optional. Built by concatenating constants (not via a method
	 * call) because an annotation element value must be a compile-time constant expression.
	 */
	static final String OPTIONAL_PHONE_REGEXP = "^$|" + ClientRequest.PHONE_REGEXP;

	/**
	 * Cleans {@link #phone} before it is stored and validated (see the class Javadoc).
	 *
	 * @param name see {@link #name}
	 * @param email see {@link #email}
	 * @param phone see {@link #phone}, normalised below
	 * @param notes see {@link #notes}
	 */
	public PartnerRequest {
		phone = PhoneNumbers.normalize(phone);
	}
}

package pt.diamondcars.catalogbackend.web.dto;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.List;
import org.junit.jupiter.api.Test;

/**
 * The phone formats the API accepts, checked on the patterns themselves ({@code @Pattern} matches
 * the whole value). The public lead and the partner clean the value first ({@link
 * PhoneNumbers#normalize}); clients and back-office leads are matched as sent, and {@code dcbo}
 * cleans them the same way before sending.
 */
class PhoneFormatTest {

	private static final List<String> PORTUGUESE = List.of("912345678", "212345678", "+351912345678");

	private static final List<String> INTERNATIONAL =
			List.of("+33612345678", "+442079460000", "+12025550123", "+4712345678", "+861234567890123");

	/**
	 * Refused by every pattern as matched here, that is, after each DTO's own normalization: too
	 * short, too long, no {@code +}, a country code starting with 0, letters, a space left in an
	 * international number, markup, or a malformed {@code +351}.
	 */
	private static final List<String> INVALID = List.of(
			"123",
			"812345678",
			"9123456789",
			"00442079460000",
			"442079460000",
			"+4412345",
			"+8612345678901234",
			"+351812345678",
			"+35191234567",
			"+3519123456789",
			"+00351912345678",
			"+0000000000",
			"+44abc5550123",
			"++442079460000",
			"+44 2079460000",
			"<img src=x onerror=alert(1)>");

	@Test
	void cleaningRemovesWhatPeopleTypeForReadabilityAndWhatCopyingBringsAlong() {
		assertThat(PhoneNumbers.normalize(null)).isNull();
		assertThat(PhoneNumbers.normalize(" +351 912 345 678 ")).isEqualTo("+351912345678");
		assertThat(PhoneNumbers.normalize("912-345-678")).isEqualTo("912345678");
		assertThat(PhoneNumbers.normalize("912.345.678")).isEqualTo("912345678");
		assertThat(PhoneNumbers.normalize("+1 (202) 555-0123")).isEqualTo("+12025550123");
		// Non-breaking and narrow non-breaking spaces, as pasted from a web page.
		assertThat(PhoneNumbers.normalize("+33\u00a06\u202f12\u00a034\u00a056\u00a078")).isEqualTo("+33612345678");
		// The direction marks a phone wraps around a number copied from a contact.
		assertThat(PhoneNumbers.normalize("\u202a+44 20 7946 0000\u202c")).isEqualTo("+442079460000");
		// Zero-width space and byte order mark, as left by some pages and editors.
		assertThat(PhoneNumbers.normalize("\ufeff+44\u200b2079460000")).isEqualTo("+442079460000");
		// The (0) is only dialled inside the country: it goes away whole, not just its parentheses.
		assertThat(PhoneNumbers.normalize("+44 (0)20 7946 0000")).isEqualTo("+442079460000");
		assertThat(PhoneNumbers.normalize("+44 (0) 20 7946 0000")).isEqualTo("+442079460000");
		assertThat(PhoneNumbers.normalize("(+44) (0)20 7946 0000")).isEqualTo("+442079460000");
		assertThat(PhoneNumbers.normalize("+351 (0) 912 345 678")).isEqualTo("+351912345678");
		// Anywhere but right after the country code, a 0 in parentheses is a digit and stays.
		assertThat(PhoneNumbers.normalize("(0)912345678")).isEqualTo("0912345678");
		assertThat(PhoneNumbers.normalize("+33 6 12 34 56 7(0)")).isEqualTo("+33612345670");
		// Not a phone number: nothing here turns it into one.
		assertThat(PhoneNumbers.normalize("<img src=x onerror=alert(1)>")).doesNotMatch(LeadRequest.PHONE_REGEXP);
		assertThat(PhoneNumbers.normalize("0044 20 7946 0000")).doesNotMatch(LeadRequest.PHONE_REGEXP);
	}

	@Test
	void publicLeadsAcceptPortugueseAndInternationalNumbers() {
		assertThat(PORTUGUESE).allMatch(phone -> phone.matches(LeadRequest.PHONE_REGEXP));
		assertThat(INTERNATIONAL).allMatch(phone -> phone.matches(LeadRequest.PHONE_REGEXP));
		assertThat(INVALID).noneMatch(phone -> phone.matches(LeadRequest.PHONE_REGEXP));
	}

	@Test
	void backOfficeClientsAndLeadsAcceptPortugueseAndInternationalNumbers() {
		assertThat(PORTUGUESE).allMatch(phone -> phone.matches(ClientRequest.PHONE_REGEXP));
		assertThat("+351 912345678").matches(ClientRequest.PHONE_REGEXP);
		assertThat(INTERNATIONAL).allMatch(phone -> phone.matches(ClientRequest.PHONE_REGEXP));
		assertThat(INVALID).noneMatch(phone -> phone.matches(ClientRequest.PHONE_REGEXP));
		assertThat("").doesNotMatch(ClientRequest.PHONE_REGEXP);
	}

	@Test
	void partnersAcceptTheSameNumbersAndAnEmptyPhone() {
		assertThat("").matches(PartnerRequest.OPTIONAL_PHONE_REGEXP);
		assertThat(PORTUGUESE).allMatch(phone -> phone.matches(PartnerRequest.OPTIONAL_PHONE_REGEXP));
		assertThat(INTERNATIONAL).allMatch(phone -> phone.matches(PartnerRequest.OPTIONAL_PHONE_REGEXP));
		assertThat(INVALID).noneMatch(phone -> phone.matches(PartnerRequest.OPTIONAL_PHONE_REGEXP));
	}
}

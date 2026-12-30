package pt.diamondcars.catalogbackend.web.dto;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.List;
import org.junit.jupiter.api.Test;

/**
 * The phone formats the API accepts, checked on the patterns themselves ({@code @Pattern} matches
 * the whole value). The public lead normalizes first (spaces and hyphens stripped, see {@link
 * LeadRequest}), partners strip spaces, clients and back-office leads are matched as sent.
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

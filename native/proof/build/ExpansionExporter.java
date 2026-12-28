import java.io.PrintWriter;
import java.lang.reflect.Field;
import java.util.Arrays;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;
import java.util.function.Supplier;
import org.languagetool.AnalyzedToken;
import org.languagetool.Languages;
import org.languagetool.tagging.de.GermanTagger;

/**
 * Exports the readings which LanguageTool's German tagger makes from the word lists of the speller, for words its
 * dictionary does not have: the forms of verbs with a prefix ("herauszusortieren"), their nouns, and adjectives.
 *
 * Usage: java -cp (classpath of LanguageTool) ExpansionExporter.java (file)
 * Each line is a form, its lemma and a tag, separated by tabs.
 */
public class ExpansionExporter {
    public static void main(String[] args) throws Exception {
        GermanTagger tagger = (GermanTagger) Languages.getLanguageForShortCode("de-DE").getTagger();
        Field field = GermanTagger.class.getDeclaredField("expansionInfos");
        field.setAccessible(true);
        Object infos = ((Supplier<?>) field.get(tagger)).get();
        Set<String> words = new TreeSet<>();
        for (Field map : infos.getClass().getDeclaredFields()) {
            map.setAccessible(true);
            if (map.get(infos) instanceof Map) {
                for (Object word : ((Map<?, ?>) map.get(infos)).keySet()) {
                    words.add((String) word);
                }
            }
        }
        try (PrintWriter writer = new PrintWriter(args[0], "UTF-8")) {
            for (String word : words) {
                if (!tagger.tag(word).isEmpty()) {
                    continue; // in the dictionary
                }
                // not as the first word, which has the readings of the lowercase word too
                for (AnalyzedToken reading : tagger.tag(Arrays.asList("Hier", word)).get(1)) {
                    if (reading.getPOSTag() != null) {
                        writer.println(word + "\t" + reading.getLemma() + "\t" + reading.getPOSTag());
                    }
                }
            }
        }
    }
}

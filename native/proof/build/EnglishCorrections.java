import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.lang.reflect.Modifier;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.regex.Pattern;
import org.languagetool.JLanguageTool;
import org.languagetool.Languages;
import org.languagetool.rules.Rule;
import org.languagetool.rules.SuggestedReplacement;

/**
 * Writes the corrections which AbstractEnglishSpellerRule has in its code: a word and its corrections, separated by tabs.
 * The word starts with "=" if these are the only corrections, with "+" if they are the first ones, and with "~" if they
 * are the first ones for any casing of it. The lines with "-" have a word which is never a correction.
 *
 * Usage: java -cp (classpath of LanguageTool) EnglishCorrections.java (output)
 */
public class EnglishCorrections {
    public static void main(String[] args) throws Exception {
        Class<?> base = Class.forName("org.languagetool.rules.en.AbstractEnglishSpellerRule");
        Rule speller = null;
        for (Rule rule : new JLanguageTool(Languages.getLanguageForShortCode("en-US")).getAllRules()) {
            speller = base.isInstance(rule) ? rule : speller;
        }
        Map<String, List<String>> lines = new TreeMap<>();
        addAll(lines, "+", (Map<?, ?>) method(base, "getTopSuggestions").invoke(null));
        addAll(lines, "~", (Map<?, ?>) method(base, "getTopSuggestionsIgnoreCase").invoke(null));

        // the patterns are only simple ones like "[Bb]eleives?"
        Method only = method(base, "getOnlySuggestions", String.class);
        for (Field field : base.getDeclaredFields()) {
            if (Modifier.isStatic(field.getModifiers()) && field.getType() == Pattern.class) {
                field.setAccessible(true);
                for (String word : expand(((Pattern) field.get(null)).pattern())) {
                    List<String> corrections = new ArrayList<>();
                    for (Object correction : (List<?>) only.invoke(speller, word)) {
                        corrections.add(((SuggestedReplacement) correction).getReplacement());
                    }
                    if (!corrections.isEmpty()) {
                        lines.put("=" + word, corrections);
                    }
                }
            }
        }
        Field notSuggested = base.getDeclaredField("lcDoNotSuggestWords");
        notSuggested.setAccessible(true);
        for (Object word : (Set<?>) notSuggested.get(null)) {
            lines.put("-" + word, List.of());
        }

        StringBuilder output = new StringBuilder();
        lines.forEach((word, corrections) -> {
            output.append(word);
            corrections.forEach(correction -> output.append('\t').append(correction));
            output.append('\n');
        });
        Files.write(Paths.get(args[0]), output.toString().getBytes(StandardCharsets.UTF_8));
    }

    private static void addAll(Map<String, List<String>> lines, String kind, Map<?, ?> corrections) {
        corrections.forEach((word, list) -> {
            List<String> texts = new ArrayList<>();
            ((List<?>) list).forEach(text -> texts.add((String) text));
            lines.put(kind + word, texts);
        });
    }

    private static Method method(Class<?> type, String name, Class<?>... parameters) throws Exception {
        Method method = type.getDeclaredMethod(name, parameters);
        method.setAccessible(true);
        return method;
    }

    /** All texts which match a pattern with only letters, "[Bb]", "s?" and "(ly)?" */
    private static List<String> expand(String pattern) {
        List<String> texts = new ArrayList<>(List.of(""));
        for (int i = 0; i < pattern.length(); ) {
            List<String> parts = new ArrayList<>();
            char start = pattern.charAt(i);
            if (start == '[' || start == '(') {
                int end = pattern.indexOf(start == '[' ? ']' : ')', i);
                String inner = pattern.substring(i + 1, end);
                if (start == '[') {
                    inner.chars().forEach(letter -> parts.add(String.valueOf((char) letter)));
                } else {
                    parts.add(inner);
                }
                i = end + 1;
            } else if (Character.isLetter(start)) {
                parts.add(String.valueOf(start));
                i++;
            } else {
                return List.of();
            }
            if (i < pattern.length() && pattern.charAt(i) == '?') {
                parts.add("");
                i++;
            }
            List<String> longer = new ArrayList<>();
            texts.forEach(text -> parts.forEach(part -> longer.add(text + part)));
            texts = longer;
        }
        return texts;
    }
}

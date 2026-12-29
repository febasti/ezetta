import java.lang.reflect.Field;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.languagetool.JLanguageTool;
import org.languagetool.Language;
import org.languagetool.Languages;
import org.languagetool.Tag;
import org.languagetool.rules.Rule;
import org.languagetool.rules.SpecificIdRule;
import org.languagetool.rules.patterns.AbstractPatternRule;
import org.languagetool.rules.patterns.RepeatedPatternRuleTransformer;

/**
 * Exports what LanguageTool says about each rule in its answers: its category, its kind and its description, whether
 * it is only for the picky mode, and its priority over the other rules, which is only in the code.
 *
 * Usage: java -cp (classpath of LanguageTool) RuleInfoExporter.java (output directory) (language codes)...
 * The codes of the variants of a language are one argument, separated by commas.
 *
 * Writes (language)/rule_info.txt: ID, number in its group (empty for a rule in Java), ID and name of the category,
 * kind, "picky" or nothing, "off" or nothing, priority, description, separated by tabs.
 *
 * Rules with a list of words can add the word to their ID, which can change the priority. (language)/rule_priorities.txt
 * has these IDs, or the start of them and a star, and their priority.
 */
public class RuleInfoExporter {
    public static void main(String[] args) throws Exception {
        for (int i = 1; i < args.length; i++) {
            Set<String> lines = new LinkedHashSet<>();
            Set<String> ids = new LinkedHashSet<>();
            Set<String> priorities = new LinkedHashSet<>();
            List<Language> languages = new ArrayList<>();
            Path directory = null;
            for (String code : args[i].split(",")) {
                Language language = Languages.getLanguageForShortCode(code);
                languages.add(language);
                directory = Paths.get(args[0], language.getShortCode());
                for (Rule rule : allRules(language)) {
                    String number = rule instanceof AbstractPatternRule ? ((AbstractPatternRule) rule).getSubId() : "";
                    lines.add(String.join("\t", rule.getId(), number == null ? "" : number,
                        rule.getCategory().getId().toString(), rule.getCategory().getName(),
                        rule.getLocQualityIssueType().toString(), rule.getTags().contains(Tag.picky) ? "picky" : "",
                        rule.isDefaultOff() || rule.getCategory().isDefaultOff() ? "off" : "",
                        String.valueOf(language.getRulePriority(rule)), rule.getDescription().replaceAll("\\s+", " ").trim(), shortMessage(rule)));
                    ids.add(rule.getId());
                    Rule withWord = new SpecificIdRule(rule.getId() + "_\u0000", "", false, rule.getCategory(),
                        rule.getLocQualityIssueType(), rule.getTags());
                    if (number == null || number.isEmpty()) {
                        if (language.getRulePriority(withWord) != language.getRulePriority(rule)) {
                            priorities.add(rule.getId() + "_*\t" + language.getRulePriority(withWord));
                        }
                    }
                }
            }
            for (Language language : languages) {
                for (Map.Entry<String, Integer> entry : ownPriorities(language).entrySet()) {
                    if (!ids.contains(entry.getKey())) {
                        priorities.add(entry.getKey() + "\t" + entry.getValue());
                    }
                }
            }
            Files.createDirectories(directory);
            List<String> sortedPriorities = new ArrayList<>(priorities);
            sortedPriorities.sort(null);
            Files.write(directory.resolve("rule_priorities.txt"), sortedPriorities, StandardCharsets.UTF_8);
            List<String> sorted = new ArrayList<>(lines);
            Files.write(directory.resolve("rule_info.txt"), sorted, StandardCharsets.UTF_8);
        }
    }

    /** All rules, with those in XML for repeated phrases in place of the ones around them. */
    private static List<Rule> allRules(Language language) throws Exception {
        List<Rule> rules = new ArrayList<>();
        for (Rule rule : new JLanguageTool(language).getAllRules()) {
            if (rule instanceof RepeatedPatternRuleTransformer.RepeatedPatternRule) {
                rules.addAll(((RepeatedPatternRuleTransformer.RepeatedPatternRule) rule).getWrappedRules());
            } else {
                rules.add(rule);
            }
        }
        return rules;
    }

    /** The few words about all matches of a rule in XML. Rules in code make them for each match. */
    private static String shortMessage(Rule rule) throws Exception {
        if (!(rule instanceof AbstractPatternRule)) {
            return "";
        }
        Object message = null;
        for (Class<?> type = rule.getClass(); type != null && message == null; type = type.getSuperclass()) {
            for (Field field : type.getDeclaredFields()) {
                if (field.getName().equals("shortMessage")) {
                    field.setAccessible(true);
                    message = field.get(rule);
                }
            }
        }
        return message == null ? "" : message.toString().replaceAll("\\s+", " ").trim();
    }

    /** The list in the class of the language, which is private. Some languages have none. */
    @SuppressWarnings("unchecked")
    private static Map<String, Integer> ownPriorities(Language language) throws Exception {
        for (Class<?> type = language.getClass(); type != null; type = type.getSuperclass()) {
            for (Field field : type.getDeclaredFields()) {
                if (field.getName().equals("id2prio")) {
                    field.setAccessible(true);
                    return (Map<String, Integer>) field.get(null);
                }
            }
        }
        return Collections.emptyMap();
    }
}

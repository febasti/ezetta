import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.TreeSet;
import org.languagetool.JLanguageTool;
import org.languagetool.Language;
import org.languagetool.Languages;
import org.languagetool.rules.AbstractCompoundRule;
import org.languagetool.rules.AbstractDashRule;
import org.languagetool.rules.AbstractRepeatedWordsRule;
import org.languagetool.rules.AbstractSimpleReplaceRule;
import org.languagetool.rules.AbstractSimpleReplaceRule2;
import org.languagetool.rules.AbstractSpecificCaseRule;
import org.languagetool.rules.AbstractWordCoherencyRule;
import org.languagetool.rules.CompoundRuleData;
import org.languagetool.rules.Rule;
import org.languagetool.rules.SynonymsData;
import org.languagetool.rules.WrongWordInContextRule;
import org.languagetool.rules.patterns.AbstractPatternRule;

/**
 * Exports the rules of LanguageTool which only consist of a word list and one of its general classes, for
 * `nlprule/src/rule/tables.rs`. Rules which are off by default are left out.
 *
 * Usage: java -cp (classpath of LanguageTool) TableRuleExporter.java (output directory) (language code)...
 * For a language with variants, their codes are one argument, separated by commas, with the default one first. Rules
 * which only some of them have get an option "variant=(code)" for each of these.
 *
 * Writes (language)/java_tables.txt. Each rule starts with a line "#rule", kind, ID and its options, and is followed by
 * "#message" lines and its entries, all separated by tabs. Prints methods which a rule overrides, since this logic is
 * not exported.
 */
public class TableRuleExporter {
    private static final List<String> HOOKS = List.of("match", "isException", "isTokenException", "isRuleMatchException",
        "isPunctuationStart", "isTagged", "findMatches", "createRuleMatch", "createReplacement", "filterReplacements",
        "mergeCompound", "isMisspelled");

    public static void main(String[] args) throws Exception {
        for (int i = 1; i < args.length; i++) {
            String[] codes = args[i].split(",");
            Path directory = Paths.get(args[0], Languages.getLanguageForShortCode(codes[0]).getShortCode());
            Files.createDirectories(directory);
            Map<String, Rule> rules = new LinkedHashMap<>();
            Map<String, List<String>> rulesOfVariants = new LinkedHashMap<>();
            for (String code : codes) {
                for (Rule rule : new JLanguageTool(Languages.getLanguageForShortCode(code)).getAllRules()) {
                    if (!rule.isDefaultOff() && !(rule instanceof AbstractPatternRule)) {
                        rules.putIfAbsent(rule.getId(), rule);
                        rulesOfVariants.computeIfAbsent(rule.getId(), id -> new ArrayList<>()).add("variant=" + code);
                    }
                }
            }
            List<String> lines = new ArrayList<>();
            for (Rule rule : rules.values()) {
                List<String> variants = rulesOfVariants.get(rule.getId());
                export(rule, variants.size() == codes.length ? List.of() : variants, lines);
            }
            Files.write(directory.resolve("java_tables.txt"), lines, StandardCharsets.UTF_8);
        }
    }

    private static void export(Rule rule, List<String> variants, List<String> lines) throws Exception {
        List<String> entries = new ArrayList<>();
        List<String> messages = new ArrayList<>();
        List<String> options = new ArrayList<>(variants);
        String kind;
        String shortMessage = "";
        if (rule instanceof AbstractSimpleReplaceRule2) {
            kind = "phrases";
            shortMessage = ((AbstractSimpleReplaceRule2) rule).getShort();
            addOption(options, "sub_ids", field(rule, "subRuleSpecificIds"));
            addOption(options, "checks_case", call(rule, "isCheckingCase"));
            addOption(options, "ignores_short_uppercase", field(rule, "ignoreShortUppercaseWords"));
            addOption(options, "has_suggestions", field(rule, "ruleHasSuggestions"));
            options.add(((AbstractSimpleReplaceRule2) rule).getCaseSensitivy().toString());
            messages.add(((AbstractSimpleReplaceRule2) rule).getMessage());
            call(rule, "lazyInit");
            Map<String, Object> phrases = new TreeMap<>();
            phrases.putAll((Map<String, Object>) field(rule, "mFullSpace"));
            phrases.putAll((Map<String, Object>) field(rule, "mFullNoSpace"));
            for (Map.Entry<String, Object> phrase : phrases.entrySet()) {
                Object message = call(phrase.getValue(), "getMessage");
                entries.add(phrase.getKey() + "\t" + call(phrase.getValue(), "getSuggestion")
                    + (message == null ? "" : "\t" + message));
            }
        } else if (rule instanceof AbstractSimpleReplaceRule) {
            AbstractSimpleReplaceRule replaceRule = (AbstractSimpleReplaceRule) rule;
            kind = "words";
            shortMessage = replaceRule.getShort();
            addOption(options, "sub_ids", field(rule, "subRuleSpecificIds"));
            addOption(options, "case_sensitive", replaceRule.isCaseSensitive());
            addOption(options, "lemmas", replaceRule.isCheckLemmas());
            addOption(options, "synthesizes", replaceRule.getSynthesizer() != null);
            addOption(options, "ignores_tagged", field(rule, "ignoreTaggedWords"));
            // some messages have all suggestions, some only the first
            String message = replaceRule.getMessage("$match", new ArrayList<>(List.of("$suggestion", "$other")));
            messages.add(message.contains("$other") ? message.replace("$suggestion, $other", "$suggestions") : message);
            new TreeMap<>(replaceRule.getWrongWords())
                .forEach((wrong, correct) -> entries.add(wrong + "\t" + String.join("|", correct)));
        } else if (rule instanceof AbstractCompoundRule) {
            CompoundRuleData data = ((AbstractCompoundRule) rule).getCompoundRuleData();
            kind = "compounds";
            shortMessage = (String) field(rule, "shortDesc");
            addOption(options, "sub_ids", field(rule, "subRuleSpecificIds"));
            addOption(options, "lowercase_start", field(rule, "sentenceStartsWithUpperCase"));
            addOption(options, "checks_spelling", overrides(rule, "isMisspelled", AbstractCompoundRule.class));
            for (String name : List.of("withHyphenMessage", "withoutHyphenMessage", "withOrWithoutHyphenMessage")) {
                messages.add((String) field(rule, name));
            }
            for (String compound : new TreeSet<>(data.getIncorrectCompounds())) {
                entries.add(compound + "\t" + (data.getJoinedSuggestion().contains(compound) ? "joined " : "")
                    + (data.getDashSuggestion().contains(compound) ? "hyphen " : "")
                    + (data.getJoinedLowerCaseSuggestion().contains(compound) ? "lowercase " : ""));
            }
        } else if (rule instanceof AbstractWordCoherencyRule) {
            kind = "coherency";
            shortMessage = (String) call(rule, "getShortMessage");
            messages.add((String) call(rule, "getMessage", "$match", "$suggestions"));
            new TreeMap<>((Map<String, Set<String>>) call(rule, "getWordMap")).forEach((word, others) ->
                entries.add(word + "\t" + String.join("|", new TreeSet<>(others))));
        } else if (rule instanceof AbstractSpecificCaseRule) {
            AbstractSpecificCaseRule caseRule = (AbstractSpecificCaseRule) rule;
            kind = "case";
            shortMessage = caseRule.getShortMessage();
            messages.add(caseRule.getInitialCapitalMessage());
            messages.add(caseRule.getOtherCapitalizationMessage());
            Map<Class<?>, Map<String, String>> phrases = (Map<Class<?>, Map<String, String>>) field(rule, "lcToProperSpelling");
            new TreeMap<>(phrases.get(rule.getClass())).forEach((lower, phrase) -> entries.add(lower + "\t" + phrase));
        } else if (rule instanceof WrongWordInContextRule) {
            kind = "contexts";
            shortMessage = (String) call(rule, "getShortMessageString");
            addOption(options, "lemmas", field(rule, "matchLemmas"));
            messages.add((String) call(rule, "getMessageString"));
            messages.add((String) call(rule, "getLongMessageString"));
            for (Object words : (List<?>) field(rule, "contextWordsSet")) {
                List<String> columns = new ArrayList<>();
                for (String name : List.of("words", "contexts", "matches", "explanations")) {
                    for (Object value : (Object[]) field(words, name)) {
                        columns.add(value.toString());
                    }
                }
                entries.add(String.join("\t", columns));
            }
        } else if (rule.getClass().getSimpleName().equals("OldSpellingRule")) {
            kind = "texts";
            shortMessage = "Alte Rechtschreibung";
            messages.add("Diese Schreibweise war nur in der alten Rechtschreibung korrekt.");
            Method read = Class.forName("org.languagetool.rules.de.SpellingData")
                .getDeclaredMethod("getCoherencyMap", String.class, boolean.class);
            read.setAccessible(true);
            Map<String, String> texts = (Map<String, String>) read.invoke(null, "/de/alt_neu.csv", false);
            new TreeMap<>(texts).forEach((old, current) -> entries.add(old + "\t" + current));
            for (String exception : (List<String>) field(rule, "EXCEPTIONS")) {
                entries.add(exception + "\t");
            }
        } else if (rule instanceof AbstractRepeatedWordsRule) {
            kind = "repeated";
            shortMessage = (String) call(rule, "getShortMessage");
            messages.add((String) call(rule, "getMessage"));
            new TreeMap<>((Map<String, SynonymsData>) call(rule, "getWordsToCheck")).forEach((word, data) -> {
                List<String> conditions = new ArrayList<>();
                conditions.add(data.getPostag() == null ? "" : data.getPostag());
                if (data.getChunk() != null) {
                    conditions.add(data.getChunk());
                }
                entries.add(word + "\t" + String.join("/", conditions) + "\t" + String.join("|", data.getSynonyms()));
            });
        } else if (rule instanceof AbstractDashRule) {
            kind = "dashes";
            messages.add(((AbstractDashRule) rule).getMessage());
            // the last part of the package is the language
            String path = "/" + rule.getClass().getPackageName().replaceAll(".*[.]", "") + "/compounds.txt";
            for (String line : new TreeSet<>(JLanguageTool.getDataBroker().getFromResourceDirAsLines(path))) {
                // what is written together is no word with a hyphen
                if (!line.isEmpty() && !line.startsWith("#") && !line.endsWith("+") && !line.endsWith("?")) {
                    entries.add(line.replaceFirst("[*$]$", "") + "\t-");
                }
            }
        } else if (rule.getClass().getSimpleName().equals("PreferredWordRule")) {
            kind = "words";
            shortMessage = "Gebruikelijker woord";
            options.add("case_sensitive");
            messages.add("Voor dit woord is een gebruikelijker alternatief.");
            for (String line : JLanguageTool.getDataBroker().getFromResourceDirAsLines("/nl/preferredwords.csv")) {
                if (!line.startsWith("#")) {
                    entries.add(line.replace(';', '\t'));
                }
            }
        } else if (rule.getClass().getSimpleName().equals("SpaceInCompoundRule")) {
            kind = "spaces";
            options.add("sub_ids");
            Map<String, String> meanings = (Map<String, String>) field(rule, "normalizedCompound2message");
            Method glue = Class.forName("org.languagetool.rules.nl.Tools").getDeclaredMethod("glueParts", String[].class);
            Method split = rule.getClass().getDeclaredMethod("generateVariants", String.class, List.class, Set.class);
            glue.setAccessible(true);
            split.setAccessible(true);
            for (String line : JLanguageTool.getDataBroker().getFromResourceDirAsLines("/nl/multipartcompounds.txt")) {
                if (!line.startsWith("#")) {
                    Set<String> spellings = new TreeSet<>();
                    split.invoke(null, "", Arrays.asList(line.split("\\|")[0].split(" ")), spellings);
                    for (String spelling : spellings) {
                        String compound = (String) glue.invoke(null, (Object) spelling.split(" "));
                        if (spelling.contains(" ") && meanings.containsKey(compound)) {
                            entries.add(spelling + "\t" + compound + "\t" + meanings.get(compound));
                        }
                    }
                }
            }
        } else {
            return;
        }
        // the matches of this rule have an ID of their own
        String id = rule.getId().equals("NL_PREFERRED_WORD_RULE") ? "NL_PREFERRED_WORD_RULE_INTERNAL" : rule.getId();
        lines.add("#rule\t" + kind + "\t" + id + "\t" + String.join(" ", options));
        messages.forEach(message -> lines.add("#message\t" + message));
        if (shortMessage != null && !shortMessage.isEmpty()) {
            lines.add("#short\t" + shortMessage);
        }
        lines.addAll(entries);
        List<String> overridden = new ArrayList<>();
        for (String hook : HOOKS) {
            if (overrides(rule, hook, null)) {
                overridden.add(hook);
            }
        }
        System.out.println(rule.getId() + ": " + kind + ", " + entries.size() + " entries, " + options
            + (overridden.isEmpty() ? "" : ", overrides " + overridden));
    }

    private static void addOption(List<String> options, String name, Object isSet) {
        if ((Boolean) isSet) {
            options.add(name);
        }
    }

    /** Whether a subclass of one of the general classes has its own version of the method. */
    private static boolean overrides(Rule rule, String name, Class<?> base) {
        for (Class<?> type = rule.getClass(); type != Rule.class && type != base; type = type.getSuperclass()) {
            if (type.getPackageName().equals("org.languagetool.rules")) {
                return false;
            }
            if (Arrays.stream(type.getDeclaredMethods()).anyMatch(method -> method.getName().equals(name))) {
                return true;
            }
        }
        return false;
    }

    private static Object field(Object object, String name) throws Exception {
        for (Class<?> type = object.getClass(); type != null; type = type.getSuperclass()) {
            for (Field field : type.getDeclaredFields()) {
                if (field.getName().equals(name)) {
                    field.setAccessible(true);
                    return field.get(object);
                }
            }
        }
        throw new NoSuchFieldException(name);
    }

    private static Object call(Object object, String name, Object... arguments) throws Exception {
        for (Class<?> type = object.getClass(); type != null; type = type.getSuperclass()) {
            for (Method method : type.getDeclaredMethods()) {
                if (method.getName().equals(name) && method.getParameterCount() == arguments.length
                    && !java.lang.reflect.Modifier.isAbstract(method.getModifiers())) {
                    method.setAccessible(true);
                    return method.invoke(object, arguments);
                }
            }
        }
        throw new NoSuchMethodException(name);
    }
}

import java.io.PrintWriter;
import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collection;
import java.util.List;
import java.util.TreeSet;
import org.languagetool.JLanguageTool;
import org.languagetool.Language;
import org.languagetool.Languages;
import org.languagetool.rules.Rule;
import org.languagetool.rules.patterns.AbstractPatternRule;
import org.languagetool.rules.patterns.PatternToken;
import org.languagetool.rules.patterns.RegexPatternRule;
import org.languagetool.rules.spelling.SpellingCheckRule;
import org.languagetool.tagging.disambiguation.rules.DisambiguationPatternRule;

/**
 * Exports what LanguageTool only defines in Java: the list of rules implemented in Java, and their exceptions
 * ("antipatterns") in the XML format of the grammar rules.
 *
 * Usage: java -cp (classpath of LanguageTool) JavaRuleExporter.java (output directory) (language code)...
 *
 * Writes (language)/java_rules.xml with one rule per Java rule with antipatterns (the pattern is only a
 * placeholder), and (language)/java_rules.txt with ID, "on" or "off" by default, number of antipatterns, class and
 * description of each Java rule.
 */
public class JavaRuleExporter {
    public static void main(String[] args) throws Exception {
        for (int i = 1; i < args.length; i++) {
            Language language = Languages.getLanguageForShortCode(args[i]);
            Path directory = Paths.get(args[0], language.getShortCode());
            Files.createDirectories(directory);
            export(language, directory);
            exportLists(language, directory);
        }
    }

    /** Word lists which are only in the code, as (rules file) lines of name, tab and value. */
    private static void exportLists(Language language, Path directory) throws Exception {
        List<String> lines = new ArrayList<>();
        if (language.getShortCode().equals("de")) {
            addList(lines, "case_words", "org.languagetool.rules.de.CaseRule", "exceptions");
            addList(lines, "case_phrases", "org.languagetool.rules.de.CaseRuleExceptions", "exceptions");
            addList(lines, "languages", "org.languagetool.rules.de.LanguageNames", "languages");
        }
        Files.write(directory.resolve("java_lists.txt"), lines, StandardCharsets.UTF_8);
    }

    private static void addList(List<String> lines, String name, String className, String fieldName) throws Exception {
        Field field = Class.forName(className).getDeclaredField(fieldName);
        field.setAccessible(true);
        Object value = field.get(null);
        TreeSet<String> words = new TreeSet<>();
        for (Object word : value instanceof Object[] ? Arrays.asList((Object[]) value) : (Collection<?>) value) {
            words.add((String) word);
        }
        words.forEach(word -> lines.add(name + "\t" + word));
    }

    private static void export(Language language, Path directory) throws Exception {
        List<String> list = new ArrayList<>();
        try (PrintWriter xml = new PrintWriter(directory.resolve("java_rules.xml").toFile(), "UTF-8")) {
            xml.println("<?xml version=\"1.0\" encoding=\"UTF-8\"?>");
            xml.println("<rules lang=\"" + language.getShortCode() + "\">");
            xml.println("<category id=\"JAVA\" name=\"Java\">");
            for (Rule rule : new JLanguageTool(language).getAllRules()) {
                if (rule instanceof AbstractPatternRule || rule instanceof RegexPatternRule) {
                    continue;
                }
                // the exceptions of these are the phrases of the word lists
                List<DisambiguationPatternRule> antiPatterns = rule instanceof SpellingCheckRule ? List.of() : rule.getAntiPatterns();
                list.add(String.join("\t", rule.getId(), rule.isDefaultOff() ? "off" : "on",
                    String.valueOf(antiPatterns.size()), rule.getClass().getName(), rule.getDescription()));
                if (antiPatterns.isEmpty()) {
                    continue;
                }
                xml.println("<rule id=\"" + escape(rule.getId()) + "\" name=\"" + escape(rule.getId()) + "\">");
                for (DisambiguationPatternRule antiPattern : antiPatterns) {
                    writeAntiPattern(xml, antiPattern.getPatternTokens());
                }
                xml.println("<pattern><token postag=\"SENT_START\"/></pattern>");
                xml.println("<message>-</message>");
                xml.println("<example>-</example>");
                xml.println("</rule>");
            }
            xml.println("</category>");
            xml.println("</rules>");
        }
        Files.write(directory.resolve("java_rules.txt"), list, StandardCharsets.UTF_8);
    }

    private static void writeAntiPattern(PrintWriter xml, List<PatternToken> tokens) {
        boolean hasMarker = tokens.stream().anyMatch(token -> !token.isInsideMarker());
        boolean inMarker = false;
        xml.println("<antipattern>");
        for (PatternToken token : tokens) {
            if (hasMarker && token.isInsideMarker() != inMarker) {
                inMarker = !inMarker;
                xml.println(inMarker ? "<marker>" : "</marker>");
            }
            if (token.hasOrGroup() || token.hasAndGroup()) {
                String group = token.hasOrGroup() ? "or" : "and";
                xml.println("<" + group + ">");
                writeToken(xml, token);
                for (PatternToken other : token.hasOrGroup() ? token.getOrGroup() : token.getAndGroup()) {
                    writeToken(xml, other);
                }
                xml.println("</" + group + ">");
            } else {
                writeToken(xml, token);
            }
        }
        if (inMarker) {
            xml.println("</marker>");
        }
        xml.println("</antipattern>");
    }

    private static void writeToken(PrintWriter xml, PatternToken token) {
        xml.print("<token" + attributes(token));
        if (token.getSkipNext() != 0) {
            xml.print(" skip=\"" + token.getSkipNext() + "\"");
        }
        if (token.getMinOccurrence() != 1) {
            xml.print(" min=\"" + token.getMinOccurrence() + "\"");
        }
        if (token.getMaxOccurrence() != 1) {
            xml.print(" max=\"" + token.getMaxOccurrence() + "\"");
        }
        xml.print(">" + escape(text(token)));
        if (token.hasExceptionList()) {
            for (PatternToken exception : token.getExceptionList()) {
                String scope = isForNextToken(exception) ? " scope=\"next\"" : "";
                xml.print("<exception" + attributes(exception) + scope + ">" + escape(text(exception)) + "</exception>");
            }
        }
        if (token.hasPreviousException()) {
            throw new IllegalStateException("previous exceptions are not supported: " + token);
        }
        xml.println("</token>");
    }

    // there is no method for this
    private static boolean isForNextToken(PatternToken exception) {
        try {
            Field flag = PatternToken.class.getDeclaredField("EXCEPTION_VALID_NEXT_MASK");
            Method hasFlag = PatternToken.class.getDeclaredMethod("hasFlag", int.class);
            flag.setAccessible(true);
            hasFlag.setAccessible(true);
            return (boolean) hasFlag.invoke(exception, flag.getInt(null));
        } catch (ReflectiveOperationException error) {
            throw new IllegalStateException(error);
        }
    }

    private static String text(PatternToken token) {
        return token.getString() == null ? "" : token.getString();
    }

    private static String attributes(PatternToken token) {
        StringBuilder attributes = new StringBuilder();
        if (!text(token).isEmpty()) {
            if (token.isRegularExpression()) {
                attributes.append(" regexp=\"yes\"");
            }
            if (token.isCaseSensitive()) {
                attributes.append(" case_sensitive=\"yes\"");
            }
            if (token.isInflected()) {
                attributes.append(" inflected=\"yes\"");
            }
        }
        if (token.getNegation()) {
            attributes.append(" negate=\"yes\"");
        }
        if (token.getPOStag() != null) {
            attributes.append(" postag=\"").append(escape(token.getPOStag())).append("\"");
            if (token.isPOStagRegularExpression()) {
                attributes.append(" postag_regexp=\"yes\"");
            }
            if (token.getPOSNegation()) {
                attributes.append(" negate_pos=\"yes\"");
            }
        }
        return attributes.toString();
    }

    private static String escape(String text) {
        return text.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace("\"", "&quot;");
    }
}

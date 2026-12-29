import java.io.Writer;
import java.lang.reflect.Field;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.TreeSet;
import org.languagetool.tokenizers.de.GermanCompoundTokenizer;

/**
 * Exports what LanguageTool splits German compounds with: jWordSplitter's words and exceptions, and those which
 * LanguageTool adds to them.
 *
 * Each line is "word", a tab and a lowercase word, or "exception", a tab and the parts of a word, separated by "|".
 *
 * Usage: java -cp (classpath of LanguageTool) SplitterExporter.java (output)
 */
public class SplitterExporter {
    private static Object read(Object object, Class<?> type, String name) throws Exception {
        for (; type != null; type = type.getSuperclass()) {
            for (Field field : type.getDeclaredFields()) {
                if (field.getName().equals(name)) {
                    field.setAccessible(true);
                    return field.get(object);
                }
            }
        }
        throw new NoSuchFieldException(name);
    }

    @SuppressWarnings("unchecked")
    public static void main(String[] args) throws Exception {
        Object tokenizer = GermanCompoundTokenizer.getStrictInstance();
        Object splitter = read(tokenizer, tokenizer.getClass(), "wordSplitter");
        Set<String> words = (Set<String>) read(splitter, splitter.getClass(), "words");
        Object exceptions = read(splitter, splitter.getClass(), "exceptionSplits");
        Map<String, List<String>> parts = (Map<String, List<String>>) read(exceptions, exceptions.getClass(), "exceptionMap");
        try (Writer output = Files.newBufferedWriter(Paths.get(args[0]))) {
            for (String word : new TreeSet<>(words)) {
                output.write("word\t" + word + "\n");
            }
            for (Map.Entry<String, List<String>> entry : new TreeMap<>(parts).entrySet()) {
                String joined = String.join("", entry.getValue()).toLowerCase();
                if (!joined.equals(entry.getKey())) {
                    System.err.println("left out, its parts are another word: " + entry);
                    continue;
                }
                output.write("exception\t" + String.join("|", entry.getValue()).toLowerCase() + "\n");
            }
        }
    }
}

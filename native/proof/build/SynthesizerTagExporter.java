import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.List;
import org.languagetool.Languages;
import org.languagetool.synthesis.BaseSynthesizer;

/**
 * Exports the tags for which LanguageTool looks up the forms of a word, in its order. The forms of a word come in the
 * order of their tags, and the first one is the one which is taken.
 *
 * Usage: java -cp (classpath of LanguageTool) SynthesizerTagExporter.java (output directory) (language codes)...
 * Writes (language)/tags/synth_tags.txt with one tag a line.
 */
public class SynthesizerTagExporter {
    public static void main(String[] args) throws Exception {
        for (int i = 1; i < args.length; i++) {
            Object synthesizer = Languages.getLanguageForShortCode(args[i]).getSynthesizer();
            Method load = BaseSynthesizer.class.getDeclaredMethod("initPossibleTags");
            load.setAccessible(true);
            load.invoke(synthesizer);
            Field field = BaseSynthesizer.class.getDeclaredField("possibleTags");
            field.setAccessible(true);
            @SuppressWarnings("unchecked")
            List<String> tags = (List<String>) field.get(synthesizer);
            Path file = Paths.get(args[0], args[i].split("-")[0], "tags", "synth_tags.txt");
            Files.write(file, String.join("\n", tags).concat("\n").getBytes("UTF-8"));
        }
    }
}

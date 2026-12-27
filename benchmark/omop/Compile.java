import java.io.*;
import java.nio.charset.StandardCharsets;
import org.ohdsi.circe.cohortdefinition.CohortExpressionQueryBuilder;
import org.ohdsi.circe.cohortdefinition.CohortExpressionQueryBuilder.BuildExpressionQueryOptions;
import org.ohdsi.sql.SqlTranslate;

class Compile {
    public static void main(String[] args) throws Exception {
        var reader = new BufferedReader(new InputStreamReader(System.in, StandardCharsets.UTF_8));
        var builder = new CohortExpressionQueryBuilder();
        int id = 0;
        for (String line; (line = reader.readLine()) != null;) {
            var options = BuildExpressionQueryOptions.fromJson("""
                {"cdmSchema":"pg_temp","vocabularySchema":"pg_temp","resultSchema":"pg_temp",
                 "targetTable":"cohort","cohortId":%d,"generateStats":false}
                """.formatted(++id));
            var sql = builder.buildExpressionQuery(line, options);
            System.out.println(SqlTranslate.translateSql(org.ohdsi.sql.SqlRender.renderSql(sql, new String[0], new String[0]), "postgresql"));
        }
    }
}
